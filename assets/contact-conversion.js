/* Google Ads "Contact" conversion: any click on a WhatsApp or mailto link, on every page.
   One delegated listener, so links added later (or set by script) are covered too. */
document.addEventListener('click', function (e) {
  var a = e.target.closest && e.target.closest('a[href]');
  if (!a) return;
  var href = a.getAttribute('href') || '';
  if (/^(https?:\/\/)?(wa\.me|api\.whatsapp\.com)\//i.test(href) || /^mailto:/i.test(href)) {
    if (typeof gtag === 'function') {
      gtag('event', 'conversion', {
        send_to: 'AW-18567902530/Pn2hCOHyj8kdEMLq7pVF',
        transport_type: 'beacon'
      });
    }
  }
}, true);
