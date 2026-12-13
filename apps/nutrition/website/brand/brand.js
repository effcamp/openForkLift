// openNutrition brand page: tap a colour to copy its hex value. Nothing else.
(() => {
  const status = document.getElementById('copy-status')
  document.querySelectorAll('.bg-sw').forEach(b => b.addEventListener('click', async () => {
    let ok = false
    try { await navigator.clipboard.writeText(b.dataset.copy); ok = true } catch {}
    b.querySelector('.bg-copied').textContent = ok ? 'Copied' : b.dataset.copy
    b.classList.add('is-copied')
    if (status) status.textContent = ok ? b.dataset.copy + ' copied' : 'Copy ' + b.dataset.copy + ' by hand'
    setTimeout(() => b.classList.remove('is-copied'), 1400)
  }))
})()
