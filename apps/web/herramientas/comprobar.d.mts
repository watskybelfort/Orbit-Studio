interface Fallo { name: string; severity: string; range: string }
export function paqueteDe(modulo: string): string | null;
export function repartir(vulnerabilities: Record<string, Fallo>, paquetes: Set<string>): { suyas: Fallo[]; ajenas: Fallo[] };
