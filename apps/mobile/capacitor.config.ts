import type { CapacitorConfig } from "@capacitor/cli";

// appId 定了就不能改：改了系统会当成另一个 App，本机数据也跟着分家。
const config: CapacitorConfig = {
  appId: "app.zday",
  appName: "zday",
  webDir: "../web/dist",
};

export default config;
