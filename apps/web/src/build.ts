// The build's name, stamped into the page by the build (vite.config.ts, "md-build").
export const BUILD: string = document.querySelector<HTMLMetaElement>('meta[name="md-build"]')?.content ?? "development";
