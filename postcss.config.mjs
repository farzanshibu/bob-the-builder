// Tailwind v4 ships its PostCSS plugin as its own package, and handles vendor
// prefixing itself, so autoprefixer is no longer in the chain.
export default { plugins: { "@tailwindcss/postcss": {} } };
