/** 安卓返回键：能退就退，退到最底层就最小化。系统默认是直接退出。 */
export async function minimizeOnRootBack(): Promise<void> {
  const { App } = await import("@capacitor/app");
  await App.addListener("backButton", ({ canGoBack }) => {
    if (canGoBack) history.back();
    else void App.minimizeApp();
  });
}
