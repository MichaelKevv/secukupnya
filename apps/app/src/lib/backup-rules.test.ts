import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Cadangan Android tetap menyala, kecuali token sesi dan antrean notifikasi. Salah nama berkas tidak
 * menimbulkan galat apa pun di Android, jadi dijaga di sini.
 */
const MAIN = join(import.meta.dirname, '../../android/app/src/main');
const read = (path: string) => readFileSync(join(MAIN, path), 'utf8');
const xml = (path: string) => read(path).replace(/<!--[\s\S]*?-->/g, '');

const prefsOf = (cls: string) =>
  /String PREFS = "([^"]+)"/.exec(read(`java/id/trilinedlabs/keuangan/${cls}.java`))![1]!;
const expected = ['SecureTokenPlugin', 'NotifListenerService']
  .map((cls) => `sharedpref/${prefsOf(cls)}.xml`)
  .sort();

const block = (text: string, tag: string) =>
  new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(text)?.[1] ?? '';
const excluded = (text: string) =>
  [...text.matchAll(/<exclude\s+domain="([^"]+)"\s+path="([^"]+)"\s*\/>/g)]
    .map((m) => `${m[1]}/${m[2]}`)
    .sort();

describe('aturan cadangan Android', () => {
  const modern = xml('res/xml/data_extraction_rules.xml');
  const legacy = xml('res/xml/backup_rules.xml');

  it.each(['cloud-backup', 'device-transfer'])(
    'Android 12+: <%s> mengecualikan berkas PREFS',
    (tag) => {
      expect(excluded(block(modern, tag))).toEqual(expected);
    },
  );

  it('Android 11 ke bawah: berkas PREFS yang sama', () => {
    expect(excluded(block(legacy, 'full-backup-content'))).toEqual(expected);
  });

  it('tanpa <include>: satu saja membuat data lain berhenti dicadangkan', () => {
    expect(modern + legacy).not.toMatch(/<include/);
  });

  it('manifest memakai kedua berkas dan cadangan tetap menyala', () => {
    const app = /<application\s[^>]*>/.exec(xml('AndroidManifest.xml'))![0];
    expect(app).toContain('android:allowBackup="true"');
    expect(app).toContain('android:dataExtractionRules="@xml/data_extraction_rules"');
    expect(app).toContain('android:fullBackupContent="@xml/backup_rules"');
  });
});
