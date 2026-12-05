/**
 * Non-Destructive Release Readiness Audit
 *
 * Audits release prerequisites without mutating external systems or exposing secret values:
 *   1. Local repo version metadata (package.json vs TSMB_VERSION)
 *   2. GitHub Repository & Environment Secrets (`gh secret list`)
 *   3. GitHub `production` Environment Protection Rules (`required_reviewers`, `branch_policy`)
 *   4. Live read-only HTTPS probes against Staging & Production `/wp-json/thrivingskill/v1/config`
 *      (detecting edge WAF HTTP 403 blocks vs deployed `plugin_version` vs repo `TSMB_VERSION`)
 *
 * Usage:
 *   node scripts/check_release_readiness.js           # Always exits 0 (report mode)
 *   node scripts/check_release_readiness.js --strict  # Exits 1 if any [ACTION REQUIRED] item exists
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const STRICT_MODE = process.argv.includes('--strict');
const REQUEST_TIMEOUT_MS = Number(process.env.RELEASE_CHECK_TIMEOUT_MS || 15000);
const REPO_SLUG = 'Sajid-ul-Islam/thrivingskill.app';

const counts = {
  ready: 0,
  warn: 0,
  actionRequired: 0,
};

function report(level, area, item, detail) {
  let tag = '[READY]';
  if (level === 'WARN') {
    tag = '[WARN]';
    counts.warn += 1;
  } else if (level === 'ACTION') {
    tag = '[ACTION REQUIRED]';
    counts.actionRequired += 1;
  } else {
    counts.ready += 1;
  }
  console.log(`${tag.padEnd(17)} ${area} :: ${item}${detail ? ` — ${detail}` : ''}`);
}

function readPackageVersion() {
  const pkgPath = path.join(ROOT, 'package.json');
  return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
}

function readPluginVersion() {
  const phpPath = path.join(ROOT, 'backend-plugin', 'ts-mobile-bridge', 'ts-mobile-bridge.php');
  const php = fs.readFileSync(phpPath, 'utf8');
  const match = php.match(/define\(\s*'TSMB_VERSION'\s*,\s*'([^']+)'\s*\)/);
  return match ? match[1] : null;
}

function runGh(args) {
  try {
    const stdout = execFileSync('gh', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15000,
    });
    return { ok: true, stdout: stdout.trim(), error: null };
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : '';
    const message = stderr || err?.message || String(err);
    return { ok: false, stdout: '', error: message };
  }
}

function parseSecretNames(stdout) {
  if (!stdout) return new Set();
  const names = new Set();
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // `gh secret list` prints `NAME\tUPDATED` (tab/whitespace separated), never secret values.
    const name = trimmed.split(/\s+/)[0];
    if (name && name.toUpperCase() !== 'NAME') {
      names.add(name);
    }
  }
  return names;
}

function checkGitHubSecretsAndProtection() {
  const versionCheck = runGh(['--version']);
  if (!versionCheck.ok) {
    report(
      'WARN',
      'GitHub CLI',
      'gh availability',
      'gh CLI not found; skipping GitHub secrets and environment protection checks'
    );
    return;
  }

  const authCheck = runGh(['auth', 'status']);
  if (!authCheck.ok) {
    report(
      'WARN',
      'GitHub CLI',
      'gh authentication',
      'gh CLI is not authenticated; run `gh auth login` to verify repository secrets & environments'
    );
    return;
  }

  // 1. Repository secrets
  const repoSecretsRes = runGh(['secret', 'list']);
  if (!repoSecretsRes.ok) {
    report('WARN', 'GitHub Secrets (Repo)', 'gh secret list', repoSecretsRes.error);
  } else {
    const repoSecrets = parseSecretNames(repoSecretsRes.stdout);
    const requiredRepoSecrets = [
      { name: 'EXPO_TOKEN', purpose: 'EAS Build & Expo GitHub Action authentication' },
      { name: 'STAGING_TEST_USERNAME', purpose: 'Layer 2 authenticated Staging E2E learner username' },
      { name: 'STAGING_TEST_PASSWORD', purpose: 'Layer 2 authenticated Staging E2E learner password' },
    ];
    for (const item of requiredRepoSecrets) {
      if (repoSecrets.has(item.name)) {
        report('READY', 'GitHub Secrets (Repo)', item.name, 'configured');
      } else {
        report('ACTION', 'GitHub Secrets (Repo)', item.name, `missing (${item.purpose})`);
      }
    }

    const sentryKeys = ['SENTRY_ORG', 'SENTRY_PROJECT', 'SENTRY_AUTH_TOKEN', 'EXPO_PUBLIC_SENTRY_DSN'];
    for (const key of sentryKeys) {
      const inGithub = repoSecrets.has(key);
      const inLocalEnv = Boolean(process.env[key]);
      if (inGithub || inLocalEnv) {
        report(
          'READY',
          'Sentry Config',
          key,
          inGithub ? 'configured in GitHub secrets' : 'set in local environment'
        );
      } else {
        report(
          'WARN',
          'Sentry Config',
          key,
          'not found in GitHub repo secrets or local env (verify in EAS environment variables if Sentry upload/telemetry is enabled)'
        );
      }
    }
  }

  // 2. Environment SSH deployment secrets (staging & production)
  const requiredEnvSecrets = [
    'WP_SSH_HOST',
    'WP_SSH_USER',
    'WP_SSH_PRIVATE_KEY',
    'WP_SSH_KNOWN_HOSTS',
    'WP_SITE_PATH',
  ];
  for (const envName of ['staging', 'production']) {
    const envSecretsRes = runGh(['secret', 'list', '--env', envName]);
    if (!envSecretsRes.ok) {
      report('ACTION', `GitHub Secrets (${envName})`, 'gh secret list', envSecretsRes.error);
      continue;
    }
    const envSecrets = parseSecretNames(envSecretsRes.stdout);
    for (const secretName of requiredEnvSecrets) {
      if (envSecrets.has(secretName)) {
        report('READY', `GitHub Secrets (${envName})`, secretName, 'configured');
      } else {
        report(
          'ACTION',
          `GitHub Secrets (${envName})`,
          secretName,
          `missing (required by deploy-plugin.yml for ${envName})`
        );
      }
    }
    if (envSecrets.has('WP_SSH_HOST_FINGERPRINT')) {
      report('READY', `GitHub Secrets (${envName})`, 'WP_SSH_HOST_FINGERPRINT', 'configured (extra SHA256 pin)');
    } else {
      report(
        'WARN',
        `GitHub Secrets (${envName})`,
        'WP_SSH_HOST_FINGERPRINT',
        'optional SHA256 fingerprint pin not set (WP_SSH_KNOWN_HOSTS still enforces host key pinning)'
      );
    }
  }

  // 3. Production environment protection rules
  const prodEnvRes = runGh(['api', `repos/${REPO_SLUG}/environments/production`]);
  if (!prodEnvRes.ok) {
    report('ACTION', 'GitHub Environment (production)', 'protection_rules', prodEnvRes.error);
    return;
  }

  try {
    const prodEnv = JSON.parse(prodEnvRes.stdout);
    const rules = Array.isArray(prodEnv.protection_rules) ? prodEnv.protection_rules : [];
    const reviewersRule = rules.find((r) => r.type === 'required_reviewers');
    const branchRule = rules.find((r) => r.type === 'branch_policy');
    const reviewerCount = Array.isArray(reviewersRule?.reviewers) ? reviewersRule.reviewers.length : 0;

    if (reviewerCount > 0) {
      report(
        'READY',
        'GitHub Environment (production)',
        'required_reviewers',
        `${reviewerCount} required reviewer(s) configured`
      );
    } else {
      report(
        'ACTION',
        'GitHub Environment (production)',
        'required_reviewers',
        'no required reviewers configured on production environment'
      );
    }

    if (branchRule) {
      const policy = prodEnv.deployment_branch_policy || {};
      report(
        'READY',
        'GitHub Environment (production)',
        'branch_policy',
        `enabled (protected_branches=${Boolean(policy.protected_branches)}, custom_branch_policies=${Boolean(policy.custom_branch_policies)})`
      );
    } else {
      report(
        'ACTION',
        'GitHub Environment (production)',
        'branch_policy',
        'missing deployment branch restriction on production environment'
      );
    }
  } catch (err) {
    report(
      'WARN',
      'GitHub Environment (production)',
      'protection_rules',
      `failed to parse GitHub API response (${err?.message || String(err)})`
    );
  }
}

async function probeConfigEndpoint(label, url, expectedPluginVersion, pkgVersion) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': `ThrivingSkillsApp/${pkgVersion} (Release-Readiness-Check)`,
      },
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    const cfMitigated = res.headers?.get?.('cf-mitigated');
    const isWpRestJson = Boolean(json && typeof json.code === 'string');

    if (res.status === 403 && (!isWpRestJson || cfMitigated)) {
      report(
        'ACTION',
        `Backend Probe (${label})`,
        url,
        'HTTP 403 from edge WAF/Cloudflare — allowlist /wp-json/ and /wp-json/thrivingskill/v1/* in WAF'
      );
      return;
    }

    if (!res.ok || !json) {
      report(
        'ACTION',
        `Backend Probe (${label})`,
        url,
        `HTTP ${res.status}${json?.code ? ` (${json.code})` : ' (non-JSON response)'}`
      );
      return;
    }

    const deployedPluginVersion = json.plugin_version || null;
    if (!deployedPluginVersion) {
      report(
        'ACTION',
        `Backend Probe (${label})`,
        'plugin_version',
        `HTTP 200 but plugin_version missing (expected v${expectedPluginVersion}; deploy ts-mobile-bridge)`
      );
      return;
    }

    if (deployedPluginVersion === expectedPluginVersion) {
      report(
        'READY',
        `Backend Probe (${label})`,
        'plugin_version',
        `v${deployedPluginVersion} matches repo TSMB_VERSION v${expectedPluginVersion}`
      );
    } else {
      report(
        'ACTION',
        `Backend Probe (${label})`,
        'plugin_version',
        `deployed v${deployedPluginVersion} != repo TSMB_VERSION v${expectedPluginVersion} (deploy updated ts-mobile-bridge)`
      );
    }
  } catch (err) {
    report(
      'ACTION',
      `Backend Probe (${label})`,
      url,
      `network/timeout error: ${err?.message || String(err)}`
    );
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const pkgVersion = readPackageVersion();
  const pluginVersion = readPluginVersion();

  console.log('==============================================================');
  console.log('  THRIVING SKILLS RELEASE READINESS AUDIT');
  console.log(`  Repo App: ${pkgVersion} | TSMB_VERSION: ${pluginVersion || 'unknown'} | Strict: ${STRICT_MODE}`);
  console.log('==============================================================\n');

  if (pluginVersion && pluginVersion === pkgVersion) {
    report('READY', 'Local Version', 'package.json vs TSMB_VERSION', `both at v${pkgVersion}`);
  } else {
    report(
      'ACTION',
      'Local Version',
      'package.json vs TSMB_VERSION',
      `package.json=${pkgVersion}, TSMB_VERSION=${pluginVersion || 'missing'} (run npm run version:sync)`
    );
  }

  checkGitHubSecretsAndProtection();

  await probeConfigEndpoint(
    'staging',
    'https://staging.thrivingskill.com/wp-json/thrivingskill/v1/config',
    pluginVersion,
    pkgVersion
  );
  await probeConfigEndpoint(
    'production',
    'https://thrivingskill.com/wp-json/thrivingskill/v1/config',
    pluginVersion,
    pkgVersion
  );

  console.log('\n==============================================================');
  console.log(
    `  RELEASE READINESS SUMMARY: ${counts.ready} READY | ${counts.warn} WARN | ${counts.actionRequired} ACTION REQUIRED`
  );
  console.log('==============================================================\n');

  if (STRICT_MODE && counts.actionRequired > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌ Unhandled release readiness error:', err?.message || err);
  process.exit(STRICT_MODE ? 1 : 0);
});
