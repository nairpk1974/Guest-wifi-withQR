// Sets the Windows .exe icon and version info without Wine (pure-JS resource editor), because
// this project is built on Linux. electron-builder calls this after packing win-unpacked.
const fs = require('fs')
const path = require('path')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return
  const ResEdit = await import('resedit')
  const PELibrary = await import('pe-library')
  const appInfo = context.packager.appInfo
  const exePath = path.join(context.appOutDir, `${appInfo.productFilename}.exe`)
  const exe = PELibrary.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true })
  const res = PELibrary.NtExecutableResource.from(exe)

  const ico = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'icon.ico')))
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, ico.icons.map(i => i.data))

  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] || ResEdit.Resource.VersionInfo.createEmpty()
  const [a, b, c] = appInfo.version.split('.').map(Number)
  vi.setFileVersion(a, b, c, 0, 1033)
  vi.setProductVersion(a, b, c, 0, 1033)
  vi.setStringValues({ lang: 1033, codepage: 1200 }, {
    FileDescription: appInfo.productName,
    ProductName: appInfo.productName,
    CompanyName: 'IRFMW IT',
    InternalName: appInfo.productName,
    OriginalFilename: `${appInfo.productFilename}.exe`,
    LegalCopyright: `Copyright (c) ${new Date().getFullYear()} IRFMW`
  })
  vi.outputToResourceEntries(res.entries)
  res.outputResource(exe)
  fs.writeFileSync(exePath, Buffer.from(exe.generate()))
  console.log(`  • set icon and version info on ${path.basename(exePath)}`)
}
