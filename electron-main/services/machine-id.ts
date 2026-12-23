import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const UUID = /[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}/;
const CIM_ARGS = ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_ComputerSystemProduct).UUID'];
const OPTS = { windowsHide: true, timeout: 15000, encoding: 'utf8' as const };

function run(file: string, args: string[]): string {
  try { return String(execFileSync(file, args, { ...OPTS, stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch { return ''; }
}
function runAsync(file: string, args: string[]): Promise<string> {
  return new Promise(done => execFile(file, args, OPTS, (err, out) => done(err ? '' : String(out || ''))));
}

/** Windows installation id: unchanged by new disks, RAM or network cards; new after Windows is reinstalled. */
function windowsMachineGuid(): string {
  const out = run('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64']);
  return (out.match(/MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{20,})/)?.[1] || '').toLowerCase();
}

/** Some cheap boards report all zeros or all F; those are ignored. */
function clean(raw: string): string {
  const id = (String(raw || '').match(UUID)?.[0] || '').toLowerCase();
  return /^(0|f|-)+$/.test(id) || id.startsWith('03000200-0400-0500') ? '' : id;
}

/** Windows' own copy of the motherboard (BIOS) id. A quick registry read, so it is used to recognise the computer at start. */
function registryBios(): string {
  return clean(run('reg.exe', ['query', 'HKLM\\SYSTEM\\HardwareConfig', '/v', 'LastConfig', '/reg:64']));
}

/**
 * The motherboard id as the BIOS reports it, through Windows management. It is the trusted value, but reading it starts
 * PowerShell (1–2 seconds). If it cannot be read (blocked PowerShell, antivirus), the registry copy is used instead, so
 * the Machine ID does not change by itself.
 */
function resolveBios(cimOutput: string, registry: string): string {
  return clean(cimOutput) || registry;
}

/** Test scripts may set the Machine ID; an installed copy never accepts it. */
function testMachineId(): string {
  if (process.env.LIMS_E2E !== '1' || !process.env.LIMS_E2E_MACHINE) return '';
  // Plain Node (the licence tests) has no Electron.
  if (!process.versions.electron) return process.env.LIMS_E2E_MACHINE;
  try { return require('electron').app?.isPackaged === false ? process.env.LIMS_E2E_MACHINE : ''; } catch { return ''; }
}

export function formatMachineId(hash: Buffer): string {
  let bits = '';
  for (const byte of hash.subarray(0, 13)) bits += byte.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < 100; i += 5) out += BASE32[parseInt(bits.slice(i, i + 5), 2)];
  return out.match(/.{5}/g)!.join('-');
}

interface Parts { guid: string; reg: string; bios: string; }
const compute = (p: Parts) => formatMachineId(crypto.createHash('sha256').update(`lims-machine-v1|${p.guid}|${p.bios}`).digest());

/**
 * The trusted BIOS reading is kept in a small file, so later starts need no PowerShell. The file is only used when the
 * Windows id and the registry copy of the BIOS id still match it; a copied file on another computer is ignored. A file
 * that was copied and paired with edited registry values is caught by recheckMachineId() a few seconds after start.
 */
let cacheFile = '';
export function useMachineIdCache(file: string) { cacheFile = file; }
function readCache(): Parts | null {
  try { const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); return c && typeof c.bios === 'string' ? c : null; } catch { return null; }
}
function writeCache(p: Parts) {
  if (!cacheFile) return;
  try { fs.writeFileSync(cacheFile, JSON.stringify(p)); } catch { /* read-only folder: PowerShell is used again next start */ }
}

let cached = '';
let current: Parts | null = null;

/** Short code for this computer, e.g. ABCDE-FGHIJ-KLMNO-PQRST. No MAC address or drive letter is used. */
export function machineId(): string {
  if (cached) return cached;
  const test = testMachineId();
  if (test) return cached = test;
  const guid = windowsMachineGuid();
  const reg = registryBios();
  const saved = cacheFile ? readCache() : null;
  let bios: string;
  if (saved && saved.guid === guid && saved.reg === reg) bios = saved.bios;
  else { bios = resolveBios(run('powershell.exe', CIM_ARGS), reg); writeCache({ guid, reg, bios }); }
  if (!guid && !bios) throw new Error('This computer could not be identified. Run LIMS as a normal Windows user and try again.');
  current = { guid, reg, bios };
  return cached = compute(current);
}

/**
 * Reads the BIOS id again in the background, without holding up the start. Returns true when the Machine ID turned out
 * different from the one used at start (the licence must then be checked again).
 */
export async function recheckMachineId(): Promise<boolean> {
  if (testMachineId() || !current) return false;
  const out = await runAsync('powershell.exe', CIM_ARGS);
  // Not readable now: keep what start-up used, as a blocked PowerShell would on the first start too.
  if (!UUID.test(out)) return false;
  const bios = resolveBios(out, current.reg);
  if (bios === current.bios) return false;
  current = { ...current, bios };
  writeCache(current);
  const before = cached;
  cached = compute(current);
  return cached !== before;
}
