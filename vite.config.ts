import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    proxy: {
      // 数据抓取 + 计算引擎 → 直接代理到 FastAPI (8000)
      '/api/stock-data': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace('/api/stock-data', '/internal')
      },
      '/api/stock-calc': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace('/api/stock-calc', '/internal/calc')
      },
      '/api/stock-search': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace('/api/stock-search', '/internal/search')
      },
      // 股票 CRUD + Agent SDK + 健康检查 → Express (3000)
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true
      }
    }
  },
  css: {
    preprocessorOptions: {
      less: {
        javascriptEnabled: true
      }
    }
  }
});
