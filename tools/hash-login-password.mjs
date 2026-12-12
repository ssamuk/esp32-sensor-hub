// Password is supplied on stdin by a silent shell prompt, never as an argument.
import { Buffer } from 'node:buffer';
import { mkdir, writeFile } from 'node:fs/promises';
import { hashPassword } from '../apps/api/src/auth.ts';
process.umask(0o077);
process.stdin.setEncoding('utf8');
let input = '';
let stage = 'input';
try {
  for await (const chunk of process.stdin) {
    input += chunk.toString('utf8');
    if (Buffer.byteLength(input) > 256) throw new Error('too_long');
  }
  if (/[\r\n]/.test(input)) throw new Error('newline');
  if (input.length < 16) throw new Error('too_short');
  stage = 'hash';
  const hash = await hashPassword(input);
  input = '';
  stage = 'write';
  const directory = new URL('../secrets/', import.meta.url);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(new URL('login-password-hash', directory), hash, { flag: 'wx', mode: 0o600 });
  console.log('Tiiviste tallennettu yksityiseen secrets/login-password-hash-tiedostoon. Arvoa ei tulosteta.');
} catch (error) {
  input = '';
  const message = stage === 'input' ? {
    too_short: 'Salasana on liian lyhyt. Käytä vähintään 16 merkkiä.',
    too_long: 'Salasana on liian pitkä. Enimmäiskoko on 256 UTF-8-tavua.',
    newline: 'Syöte sisältää rivinvaihdon. Syötä pelkkä salasana yhdelle riville.',
  }[error.message] : undefined;
  console.error(message ?? (stage === 'write' && error.code === 'EEXIST'
    ? 'Tiivistetiedosto on jo olemassa. Sitä ei luettu tai ylikirjoitettu.'
    : stage === 'write' ? 'Tiivistetiedostoa ei voitu kirjoittaa. Tarkista hakemiston käyttöoikeudet paikallisesti.'
      : 'Tiivisteen luonti epäonnistui. Arvoja tai sisäisiä virhetietoja ei tulostettu.'));
  process.exitCode = 1;
}
