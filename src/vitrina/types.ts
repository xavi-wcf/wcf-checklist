export type Shelf = {
  id: string;
  name: string;
  rows: number; // fila 1 = delante/abajo, fila `rows` = fondo/arriba
  cols: number;
  off: string[]; // slots no usables, "fila,col"
};

export type Placement = { s: string; r: number; c: number }; // balda, fila, columna (esquina delantera izquierda)

export type Size = [w: number, h: number];

/** Figura que no es WCF: solo existe en la vitrina (no está en el catálogo ni en la colección). */
export type Extra = { id: string; name: string; image: string; brand: string; saga?: string };
export const isExtra = (id: string) => id.startsWith('x-');

export type Layout = {
  shelves: Shelf[];
  extras: Extra[];
  containers: string[]; // ids de figuras que funcionan como caja
  blocked: Record<string, string[]>; // contenedor -> slots bloqueados dentro, relativos a su esquina ("df,dc")
  placements: Record<string, Placement>; // figureId -> posición
  sizes: Record<string, Size>; // figureId -> [ancho, alto]; por defecto 1×1
};

export type CatalogFigure = {
  id: string;
  name: string;
  image: string;
  franchise: string;
  set: string;
  saga?: string; // id de saga (solo series que ya tienen sagas)
  resin?: boolean; // viene de una serie de resina
};

export type Status = 'owned' | 'wishlist';

export const emptyLayout = (): Layout => ({
  shelves: [{ id: 'b1', name: 'Balda 1', rows: 4, cols: 15, off: [] }],
  extras: [],
  containers: [],
  blocked: {},
  placements: {},
  sizes: {},
});
