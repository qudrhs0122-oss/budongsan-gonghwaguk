import { defineConfig } from '@apps-in-toss/web-framework/config';

export default defineConfig({
  appName: 'foreon', // 앱인토스 콘솔에 새로 만드는 앱의 영문 ID와 같아야 합니다
  brand: { primaryColor: '#F04452' },
  webView: {},
  permissions: [],
  webBundleDir: 'dist',
});
