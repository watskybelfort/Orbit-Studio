import type release from '../src/datos/release.json';

interface Publicada {
  tagName: string;
  publishedAt: string;
  isDraft: boolean;
  isPrerelease: boolean;
  assets: { name: string; size: number; digest: string | null; url: string; state: string }[];
}
export function deGitHub(publicada: Publicada): typeof release;
export function ultima(): typeof release;
