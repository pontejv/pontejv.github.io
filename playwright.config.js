// Testes da Ponte. Rodar: npm test
// Sobe o site (localhost:5173), o retransmissor de verdade rodando local com o wrangler (127.0.0.1:8787)
// e um servidor PeerJS local (127.0.0.1:9000). Nada aqui fala com os servidores de produção.
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'testes',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: 'http://localhost:5173', trace: 'off' },
  webServer: [
    { command: 'node testes/servidor.js', url: 'http://localhost:5173/index.html', reuseExistingServer: !process.env.CI },
    { command: 'npx wrangler dev --port 8787 --ip 127.0.0.1', cwd: 'worker', port: 8787, reuseExistingServer: !process.env.CI, timeout: 120_000,
      env: { WRANGLER_SEND_METRICS: 'false' } },
    { command: 'npx peer --port 9000 --host 127.0.0.1', port: 9000, reuseExistingServer: !process.env.CI },
    // servidores do invasor (testes/ataques.spec.js): retransmissor malicioso e um PeerJS que mente
    { command: 'node testes/invasor/retransmissor-malicioso.js', port: 8788, reuseExistingServer: !process.env.CI },
    { command: 'npx peer --port 9001 --host 127.0.0.1', port: 9001, reuseExistingServer: !process.env.CI },
  ],
});
