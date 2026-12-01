import { describe, expect, it } from 'vitest';
import {
  buildFolderShareUrl,
  extractFolderShareTokenFromSearch,
} from '../folderSharing';

describe('folderSharing - Enlaces de carpetas compartidas', () => {
  it('extrae correctamente el token ?folderShare= de la URL', () => {
    expect(extractFolderShareTokenFromSearch('?folderShare=abc123xyz')).toBe('abc123xyz');
    expect(extractFolderShareTokenFromSearch('?other=1')).toBeNull();
  });

  it('construye una URL válida de invitación de carpeta', () => {
    const url = buildFolderShareUrl('tok_folder_99');
    expect(url).toContain('folderShare=tok_folder_99');
  });
});
