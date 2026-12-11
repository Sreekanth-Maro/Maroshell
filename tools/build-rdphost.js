// Compiles tools/rdphost/RdpHost.cs with the C# compiler that ships with Windows (.NET Framework 4.x).
const { execFileSync } = require('child_process'); const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const fw = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const csc = path.join(fw, 'csc.exe');
if (!fs.existsSync(csc)) { console.error('csc.exe not found at ' + csc + ' (needs Windows with .NET Framework 4.x)'); process.exit(1); }
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
const out = path.join(root, 'build', 'rdphost.exe');
const refs = ['System.dll', 'System.Core.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Web.Extensions.dll', 'Microsoft.CSharp.dll'].map(r => '/r:' + r);
execFileSync(csc, ['/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/out:' + out, ...refs, path.join(root, 'tools', 'rdphost', 'RdpHost.cs')], { stdio: 'inherit' });
console.log('built ' + out);
