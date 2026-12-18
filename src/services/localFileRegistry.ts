const fileMap = new Map<string, File>();

export const localFileRegistry = {
  set(sourceVideoId: string, file: File): void {
    fileMap.set(sourceVideoId, file);
  },

  get(sourceVideoId: string): File | undefined {
    return fileMap.get(sourceVideoId);
  },

  has(sourceVideoId: string): boolean {
    return fileMap.has(sourceVideoId);
  },

  delete(sourceVideoId: string): void {
    fileMap.delete(sourceVideoId);
  },
};
