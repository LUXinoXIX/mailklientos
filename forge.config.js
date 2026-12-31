// Konfigurácia Electron Forge (zostavenie a inštalátory).
// Zámerne v čistom JavaScripte, aby Forge nepotreboval ts-node.
const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');

module.exports = {
  packagerConfig: {
    asar: true,
    appBundleId: 'io.github.luxinoxix.mailklient',
    // ikona aplikácie (Windows .ico, macOS .icns, Linux .png); zobrazovaný názov „Orbita“.
    // productName ostáva „MailKlient“ – podľa neho sa volá priečinok s nastaveniami a .exe (aktualizácie).
    icon: 'assets/icon',
    // ikona pre oznamovaciu oblasť (tray) a ikony ponuky na paneli úloh (jump) – mimo asar, v priečinku resources
    // licencie pribalených písiem (SIL OFL 1.1) idú s programom
    extraResource: ['assets/tray.png', 'assets/jump', 'assets/help', 'src/renderer/fonts/OFL-Inter.txt', 'src/renderer/fonts/OFL-PlusJakartaSans.txt'],
    // macOS: názov v Docku, Finderi a v hornom menu (priečinok nastavení ostáva podľa productName)
    extendInfo: {
      // CFBundleName nemeniť – Electron podľa neho hľadá pomocné procesy („MailKlient Helper“)
      CFBundleDisplayName: 'Orbita',
      NSHumanReadableCopyright: 'Orbita',
    },
    win32metadata: {
      ProductName: 'Orbita',
      FileDescription: 'Orbita',
      CompanyName: 'Orbita',
    },
  },
  rebuildConfig: {},
  makers: [
    // Windows: inštalátor bez práv správcu (inštaluje do %LocalAppData%).
    {
      name: '@electron-forge/maker-squirrel',
      platforms: ['win32'],
      config: {
        name: 'mailklient',
        title: 'Orbita',
        setupExe: 'MailKlient-Setup.exe',
        setupIcon: 'assets/icon.ico',
        iconUrl: 'https://raw.githubusercontent.com/LUXinoXIX/mailklientos/main/assets/icon.ico',
      },
    },
  ],
  plugins: [
    {
      name: '@electron-forge/plugin-vite',
      config: {
        build: [
          { entry: 'src/main.ts', config: 'vite.main.config.ts', target: 'main' },
          { entry: 'src/preload.ts', config: 'vite.preload.config.ts', target: 'preload' },
        ],
        renderer: [{ name: 'main_window', config: 'vite.renderer.config.ts' }],
      },
    },
    new FusesPlugin({
      version: FuseVersion.V1,
      // Mac balík sa zostavuje na Linuxe (nie je tam nástroj codesign) – ad-hoc podpis urobí v CI rcodesign
      resetAdHocDarwinSignature: process.platform === 'darwin',
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};
