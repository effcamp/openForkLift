// Render the app icons from the mark (run once after changing the logo): node scripts/build-icons.mjs
import sharp from 'sharp'
const mark = (bg, pad) => `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
${bg}<g transform="translate(256 256) scale(${pad}) translate(-256 -256)" fill="#a3e635">
<path d="M256 168c-30-22-74-26-108-4-44 28-56 90-36 150 20 60 64 110 104 110 16 0 26-8 40-8s24 8 40 8c40 0 84-50 104-110 20-60 8-122-36-150-34-22-78-18-108 4Z"/>
<rect x="244" y="96" width="24" height="76" rx="6"/><path d="M276 132c18-38 58-52 96-44-8 38-44 64-96 60Z"/></g></svg>`
const rounded = mark('<rect width="512" height="512" rx="114" fill="#0c0e12"/>', 1)
const full = mark('<rect width="512" height="512" fill="#0c0e12"/>', 1)
const maskable = mark('<rect width="512" height="512" fill="#0c0e12"/>', 0.78)
await sharp(Buffer.from(rounded)).resize(192).png().toFile('public/icons/icon-192.png')
await sharp(Buffer.from(rounded)).resize(512).png().toFile('public/icons/icon-512.png')
await sharp(Buffer.from(maskable)).resize(512).png().toFile('public/icons/maskable-512.png')
await sharp(Buffer.from(full)).resize(180).png().toFile('public/icons/apple-touch-icon.png')
await sharp(Buffer.from(rounded)).resize(32).png().toFile('public/icons/favicon-32.png')
console.log('icons written')
