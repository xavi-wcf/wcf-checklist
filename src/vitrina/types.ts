export type Shelf = {
  id: string;
  name: string;
  rows: number; // fila 1 = delante/abajo, fila `rows` = fondo/arriba
  cols: number;
  off: string[]; // slots no usables, "fila,col"
};

export type Placement = { s: string; r: number; c: number }; // balda, fila, columna (esquina delantera izquierda)

export type Size = [w: number, h: number];

export type Layout = {
  shelves: Shelf[];
  placements: Record<string, Placement>; // figureId -> posición
  sizes: Record<string, Size>; // figureId -> [ancho, alto]; por defecto 1×1
};

export type CatalogFigure = {
  id: string;
  name: string;
  image: string;
  franchise: string;
  set: string;
};

export type Status = 'owned' | 'wishlist';

export const emptyLayout = (): Layout => ({
  shelves: [{ id: 'b1', name: 'Balda 1', rows: 4, cols: 15, off: [] }],
  placements: {},
  sizes: {},
});
