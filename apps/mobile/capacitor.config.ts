import type { CapacitorConfig } from "@capacitor/cli";
import { KeyboardResize } from "@capacitor/keyboard";

// appId 定了就不能改：改了系统会当成另一个 App，本机数据也跟着分家。
const config: CapacitorConfig = {
  appId: "app.zday",
  appName: "zday",
  webDir: "../web/dist",
  server: { androidScheme: "https", cleartext: false },
  // 底色不写在这里：只能写一个值，会盖掉原生按系统深浅选的那个（MainActivity、MainViewController）
  android: { allowMixedContent: false },
  // 页面不因键盘缩小，让位全在网页层做
  plugins: { Keyboard: { resize: KeyboardResize.None } },
};

export default config;
