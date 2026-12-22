import type { CapacitorConfig } from "@capacitor/cli";
import { KeyboardResize } from "@capacitor/keyboard";

/** 和网页底色同一个值：启动瞬间、滚过头时露出的就是它。 */
const PAGE_COLOR = "#0e1320";

// appId 定了就不能改：改了系统会当成另一个 App，本机数据也跟着分家。
const config: CapacitorConfig = {
  appId: "app.zday",
  appName: "zday",
  webDir: "../web/dist",
  server: { androidScheme: "https", cleartext: false },
  android: { allowMixedContent: false, backgroundColor: PAGE_COLOR },
  ios: { backgroundColor: PAGE_COLOR },
  // 页面不因键盘缩小，让位全在网页层做
  plugins: { Keyboard: { resize: KeyboardResize.None } },
};

export default config;
