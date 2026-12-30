import type { Folder } from '../types/note';

export interface FolderTreeItem {
  folder: Folder;
  depth: number;
  pathLabel: string;
  hasChildren: boolean;
}

/**
 * Returns the set containing `folderId` plus all nested descendant folder IDs.
 * Protected against cycles.
 */
export function getDescendantFolderIds(folderId: string, folders: Folder[]): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  for (const f of folders) {
    if (!f.parentId) continue;
    const list = childrenByParent.get(f.parentId);
    if (list) list.push(f.id);
    else childrenByParent.set(f.parentId, [f.id]);
  }

  const visited = new Set<string>([folderId]);
  const queue: string[] = [folderId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const kids = childrenByParent.get(current);
    if (!kids) continue;
    for (const childId of kids) {
      if (!visited.has(childId)) {
        visited.add(childId);
        queue.push(childId);
      }
    }
  }
  return visited;
}

/**
 * Returns true if moving `folderId` under `newParentId` would create a cycle
 * (moving into itself or into any of its descendants).
 */
export function wouldCreateFolderCycle(
  folderId: string,
  newParentId: string | null | undefined,
  folders: Folder[]
): boolean {
  if (!newParentId) return false;
  if (newParentId === folderId) return true;
  const descendants = getDescendantFolderIds(folderId, folders);
  return descendants.has(newParentId);
}

/**
 * Produces a flattened DFS list of folders with depth, breadcrumb pathLabel,
 * and hasChildren flag. Orphans (dangling parentId) are promoted to root.
 */
export function buildFolderTreeOptions(folders: Folder[]): FolderTreeItem[] {
  const byId = new Map<string, Folder>();
  for (const f of folders) byId.set(f.id, f);

  const childrenMap = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const parentKey =
      f.parentId && f.parentId !== f.id && byId.has(f.parentId) ? f.parentId : null;
    const list = childrenMap.get(parentKey);
    if (list) list.push(f);
    else childrenMap.set(parentKey, [f]);
  }

  const result: FolderTreeItem[] = [];
  const visited = new Set<string>();

  const walk = (parentKey: string | null, depth: number, ancestorPath: string) => {
    const list = childrenMap.get(parentKey);
    if (!list) return;
    for (const folder of list) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      const pathLabel = ancestorPath ? `${ancestorPath} / ${folder.name}` : folder.name;
      const kids = childrenMap.get(folder.id) ?? [];
      result.push({
        folder,
        depth,
        pathLabel,
        hasChildren: kids.length > 0,
      });
      walk(folder.id, depth + 1, pathLabel);
    }
  };

  walk(null, 0, '');

  // Safety pass in case corrupted data had an isolated cycle not reachable from root
  for (const folder of folders) {
    if (!visited.has(folder.id)) {
      visited.add(folder.id);
      const kids = childrenMap.get(folder.id) ?? [];
      result.push({
        folder,
        depth: 0,
        pathLabel: folder.name,
        hasChildren: kids.length > 0,
      });
      walk(folder.id, 1, folder.name);
    }
  }

  return result;
}

const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function sanitizeFolderSegment(name: string): string {
  const withoutControls = Array.from(name, (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch)).join('');
  const cleaned = withoutControls
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 60)
    .trim()
    .replace(/\.+$/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'Folder';
  if (WINDOWS_RESERVED_NAME_RE.test(cleaned)) return `_${cleaned}`;
  return cleaned;
}

/**
 * Returns the ordered array of sanitized folder name segments from root to `folderId`
 * suitable for creating nested subdirectories during local / Obsidian sync.
 */
export function getFolderPathSegments(
  folderId: string | null | undefined,
  folders: Folder[]
): string[] {
  if (!folderId) return [];
  const byId = new Map<string, Folder>();
  for (const f of folders) byId.set(f.id, f);

  const segments: string[] = [];
  const visited = new Set<string>();
  let cur: string | null | undefined = folderId;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const folder = byId.get(cur);
    if (!folder) break;
    segments.push(sanitizeFolderSegment(folder.name));
    cur = folder.parentId ?? null;
  }
  return segments.reverse();
}

/**
 * Returns a human-readable slash-separated folder path (e.g. "Học kỳ 1 / Giải tích")
 * or empty string if the folder does not exist.
 */
export function getFolderPathLabel(
  folderId: string | null | undefined,
  folders: Folder[]
): string {
  return getFolderPathSegments(folderId, folders).join(' / ');
}
