const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtemp, writeFile, unlink, rmdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, parse } = require('node:path');
const { promisify } = require('node:util');
const { SOURCE_LIMIT } = require('../utils/catalogApieIntelligence');

const OCR_ENGINE = 'windows-media-ocr-en-v1';
const run = promisify(execFile);
let inFlight = false;
const available = () => process.platform === 'win32' &&
  ['development', 'test'].includes(process.env.NODE_ENV) && process.env.CATALOG_APIE_LOCAL_OCR_ENABLED === 'true';

// The PDF renderer needs machine paths even under a minimized fixture environment.
const windowsRuntime = () => {
  const inherited = Object.fromEntries(Object.entries(process.env).map(([key,value]) => [key.toUpperCase(),value]));
  const systemRoot = inherited.SYSTEMROOT || 'C:/Windows';
  const drive = parse(systemRoot).root;
  const machine = {
    SYSTEMROOT:systemRoot, WINDIR:systemRoot, SYSTEMDRIVE:drive.slice(0,-1),
    PROGRAMDATA:join(drive,'ProgramData'), ALLUSERSPROFILE:join(drive,'ProgramData'), PUBLIC:join(drive,'Users','Public'),
    PROGRAMFILES:join(drive,'Program Files'), 'PROGRAMFILES(X86)':join(drive,'Program Files (x86)'),
    PROGRAMW6432:join(drive,'Program Files'),
    COMMONPROGRAMFILES:join(drive,'Program Files','Common Files'),
    'COMMONPROGRAMFILES(X86)':join(drive,'Program Files (x86)','Common Files'),
    COMMONPROGRAMW6432:join(drive,'Program Files','Common Files'),
  };
  const allowed = [...Object.keys(machine),'PATH','PATHEXT','COMSPEC','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP'];
  const env = { ...machine, ...Object.fromEntries(allowed.filter(key=>inherited[key]).map(key=>[key,inherited[key]])) };
  return { shell:join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),env };
};

// This fixed one-page fixture is rendered locally. No seller PDFs enter the PDF decoder.
const notebookDocument = () => {
  const contents = 'BT /F1 28 Tf 60 670 Td (Page count: 96) Tj 0 -46 Td (Cover type: Hardcover) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + contents.length + ' >>\nstream\n' + contents + '\nendstream'];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += String(index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  const start = pdf.length;
  return Buffer.from(pdf + 'xref\n0 6\n0000000000 65535 f \n' +
    offsets.map(offset => String(offset).padStart(10,'0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n');
};

const recognize = async (bytes, kind) => {
  if (!available()) return { warning: 'OCR_UNAVAILABLE' };
  if (inFlight) return { warning: 'OCR_BUSY' };
  if (!['png','jpeg','sample-pdf'].includes(kind) || bytes.length > 4 * 1024 * 1024) return { warning: 'OCR_UNSUPPORTED' };
  inFlight = true;
  let dir, file;
  try {
    dir = await mkdtemp(join(tmpdir(), 'catalog-apie-ocr-'));
    file = join(dir, kind === 'sample-pdf' ? 'sample.pdf' : 'source.' + kind);
    await writeFile(file, bytes);
    const { shell, env } = windowsRuntime();
    const { stdout } = await run(shell, ['-NoProfile','-NonInteractive','-File',join(__dirname,'../scripts/readApieOcr.ps1'),
      '-InputPath',file,'-Kind',kind], { env, windowsHide:true, timeout:12000, maxBuffer:32000 });
    const text = stdout.trim();
    if (text.length < 8 || text.length > SOURCE_LIMIT || !/[A-Za-z]{3}/.test(text)) return { warning: 'OCR_UNREADABLE' };
    return { source: { text, hash:createHash('sha256').update(bytes).digest('hex'), version:OCR_ENGINE,
      method: kind === 'sample-pdf' ? 'document_ocr' : 'image_ocr' } };
  } catch {
    return { warning: 'OCR_UNREADABLE' };
  } finally {
    if (file) await unlink(file).catch(() => {});
    if (dir) await rmdir(dir).catch(() => {});
    inFlight = false;
  }
};

module.exports = { available, recognize, notebookDocument };
