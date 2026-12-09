(() => {
  'use strict';
  const host = document.querySelector('[data-lh-commerce]');
  if (!host) return;
  const root = host.dataset.root.replace(/\/?$/, '/');
  const quick = host.querySelector('[data-lh-quick-dialog]');
  const drawer = host.querySelector('[data-lh-cart-dialog]');
  const money = (value) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: host.dataset.currency || 'INR',
    }).format(value / 100);
  const escape = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const request = async (path, data) => {
    const response = await fetch(
      root + path,
      data
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          }
        : {}
    );
    const result = await response.json();
    if (!response.ok) throw new Error(result.description || result.message || 'Request failed');
    return result;
  };
  const product = (handle) => request(`products/${encodeURIComponent(handle)}.js`);
  const automatic = (line) => line.properties?._lh_auto === 'true';
  const qualifies = (options) =>
    options.some((o) => /^colou?r$/i.test(o.name) && /^black$/i.test(o.value)) &&
    options.some((o) => /^size$/i.test(o.name) && /^m$/i.test(o.value));
  const optionsFor = (p, v) =>
    p.options.map((o, i) => ({ name: o.name || o, value: v.options[i] }));
  const getCart = () => request('cart.js');
  const jacketVariant = async () => {
    const p = await product(host.dataset.jacket);
    const v = p.variants.find((v) => v.available && qualifies(optionsFor(p, v)));
    if (!v) throw new Error('Automatic jacket is unavailable.');
    return v.id;
  };
  // Keep one marked jacket while any qualifying line remains. Manual jackets stay untouched.
  async function reconcile(cart) {
    const needed = cart.items.some(
      (line) => !automatic(line) && qualifies(line.options_with_values || [])
    );
    const extras = cart.items.filter(automatic);
    if (needed && !extras.length) {
      await request('cart/add.js', {
        items: [{ id: await jacketVariant(), quantity: 1, properties: { _lh_auto: 'true' } }],
      });
    } else if (extras.length) {
      const updates = {};
      extras.forEach((line, i) => {
        if (!needed || i > 0 || line.quantity !== 1) updates[line.key] = needed && i === 0 ? 1 : 0;
      });
      if (Object.keys(updates).length) await request('cart/update.js', { updates });
    }
    return getCart();
  }
  function render(cart) {
    document
      .querySelectorAll('[data-lh-count], [data-lh-drawer-count]')
      .forEach((el) => (el.textContent = cart.item_count));
    drawer.querySelector('[data-lh-subtotal]').textContent = money(cart.total_price);
    drawer.querySelector('[data-lh-items]').innerHTML =
      cart.items
        .map(
          (line) => `
      <article class="lh-cart-line">
        ${line.image ? `<img src="${escape(line.image)}" alt="${escape(line.product_title)}">` : ''}
        <div>${automatic(line) ? '<small class="lh-auto">AUTO-ADDED</small>' : ''}
          <strong>${escape(line.product_title)}</strong><small>${escape(line.variant_title)}</small>
          <div class="lh-line-actions"><div class="lh-cart-quantity"><button data-key="${escape(line.key)}" data-qty="${line.quantity - 1}" ${automatic(line) ? 'disabled' : ''} aria-label="Decrease">−</button><span>${line.quantity}</span><button data-key="${escape(line.key)}" data-qty="${line.quantity + 1}" ${automatic(line) ? 'disabled' : ''} aria-label="Increase">+</button></div><button data-key="${escape(line.key)}" data-qty="0" ${automatic(line) ? 'disabled' : ''}>Remove</button></div>
        </div><strong>${money(line.final_line_price)}</strong>
      </article>`
        )
        .join('') || '<p>Your cart is empty.</p>';
    drawer.querySelector('.lh-commerce-button').toggleAttribute('hidden', !cart.item_count);
  }
  function open(dialog) {
    if (!dialog.open) dialog.showModal();
  }
  function close(dialog) {
    if (dialog.open) dialog.close();
  }
  let busy = false;
  async function mutate(task, error, button) {
    if (busy) return;
    busy = true;
    if (button) button.disabled = true;
    error.textContent = '';
    try {
      await task();
    } catch (e) {
      error.textContent = e.message;
      try {
        render(await getCart());
      } catch (_) {}
    } finally {
      busy = false;
      if (button) button.disabled = false;
    }
  }
  async function add(p, v, quantity, checkout) {
    const items = [{ id: v.id, quantity }];
    const cart = await getCart();
    if (qualifies(optionsFor(p, v)) && !cart.items.some(automatic))
      items.push({ id: await jacketVariant(), quantity: 1, properties: { _lh_auto: 'true' } });
    await request('cart/add.js', { items });
    render(await reconcile(await getCart()));
    close(quick);
    if (checkout) location.assign(root + 'checkout');
    else open(drawer);
  }
  function setupPicker(container, p, isQuick) {
    const picker = container.querySelector('[data-lh-picker]');
    const initial =
      p.variants.find((v) => v.available && qualifies(optionsFor(p, v))) ||
      p.variants.find((v) => v.available) ||
      p.variants[0];
    const selected = [...initial.options];
    if (isQuick)
      p.options.forEach((o, i) => {
        if (/^size$/i.test(o.name || o)) selected[i] = '';
      });
    const ribbons = JSON.parse(container.querySelector('[data-lh-ribbons]')?.textContent || '{}');
    const savings = JSON.parse(container.querySelector('[data-lh-savings]')?.textContent || '{}');
    function update() {
      const v = p.variants.find((v) => v.options.every((o, i) => o === selected[i]));
      picker.innerHTML = p.options
        .map((o, i) => ({ o, i }))
        .sort(
          (a, b) =>
            Number(/^size$/i.test(a.o.name || a.o)) - Number(/^size$/i.test(b.o.name || b.o))
        )
        .map(({ o, i }) => {
          const name = o.name || o;
          const values = [...new Set(p.variants.map((v) => v.options[i]))];
          const available = (value) =>
            p.variants.some(
              (v) =>
                v.available &&
                v.options[i] === value &&
                v.options.every(
                  (opt, j) =>
                    j === i ||
                    (/^colou?r$/i.test(name) &&
                      /^size$/i.test(p.options[j].name || p.options[j])) ||
                    !selected[j] ||
                    selected[j] === opt
                )
            );
          if (isQuick && /^size$/i.test(name))
            return `<label>${escape(name)}<select data-option="${i}"><option value="">Choose your size</option>${values.map((value) => `<option ${selected[i] === value ? 'selected' : ''} ${available(value) ? '' : 'disabled'}>${escape(value)}</option>`).join('')}</select></label>`;
          const isColor = /^colou?r$/i.test(name);

          const optionClass = isColor
            ? isQuick
              ? 'lh-quick-color'
              : 'lh-color-swatch'
            : 'lh-size-pill';

          return `
  <fieldset class="${isColor ? 'lh-color-field' : 'lh-size-field'}">
    <legend>
      ${isColor ? `COLOR: ${escape(selected[i] || '').toUpperCase()}` : 'SELECT SIZE'}
    </legend>

    <div class="lh-option-row">
      ${values
        .map(
          (value) => `
        <button
          type="button"
          class="${optionClass}"
          data-option="${i}"
          data-value="${escape(value)}"
          aria-label="${escape(value)}"
          aria-pressed="${selected[i] === value}"
          ${available(value) ? '' : 'disabled'}
        >
          ${
            isColor
              ? `
            <span
              class="lh-swatch"
              style="--swatch-color: ${value.toLowerCase() === 'black' ? '#222222' : '#ffffff'}"
            ></span>
          `
              : ''
          }

          ${!isColor || isQuick ? escape(value) : ''}
          ${!isColor && !isQuick && ribbons[value] ? `<span class="lh-size-ribbon">${escape(ribbons[value])}</span>` : ''}
        </button>
      `
        )
        .join('')}
    </div>
  </fieldset>
`;
        })
        .join('');
      const display =
        v ||
        p.variants.find((v) => v.options.every((o, i) => !selected[i] || o === selected[i])) ||
        initial;
      container.querySelector('[data-lh-price]').innerHTML =
        `${money(display.price)} ${display.compare_at_price > display.price ? `<del>${money(display.compare_at_price)}</del> ${savings[display.id] ? `<small class="lh-save">SAVE ${savings[display.id]}%</small>` : ''}` : ''}`;
      container
        .querySelectorAll('[data-lh-add], [data-lh-buy]')
        .forEach((b) => (b.disabled = !v?.available));
      const img = container.querySelector('.lh-main-image');
      const src = display.featured_image?.src;
      if (img && src) {
        img.removeAttribute('srcset');
        img.src = src;
      }
      container
        .querySelectorAll('[data-lh-discount]')
        .forEach(
          (el) =>
            (el.querySelector('[data-lh-offer-price]').textContent = money(
              Math.round((display.price * (100 - Number(el.dataset.lhDiscount))) / 100)
            ))
        );
      return v;
    }
    picker.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-option]');
      if (b) {
        const optionIndex = Number(b.dataset.option);
        selected[optionIndex] = b.dataset.value;
        if (/^colou?r$/i.test(p.options[optionIndex].name || p.options[optionIndex])) {
          const sizeIndex = p.options.findIndex((o) => /^size$/i.test(o.name || o));
          if (
            sizeIndex >= 0 &&
            selected[sizeIndex] &&
            !p.variants.some((v) => v.available && v.options.every((o, i) => o === selected[i]))
          ) {
            const fallback = p.variants.find(
              (v) => v.available && v.options[optionIndex] === b.dataset.value
            );
            selected[sizeIndex] = isQuick ? '' : fallback?.options[sizeIndex] || '';
          }
        }
        update();
      }
    });
    picker.addEventListener('change', (e) => {
      if (e.target.matches('select[data-option]')) {
        selected[Number(e.target.dataset.option)] = e.target.value;
        update();
      }
    });
    container.querySelectorAll('[data-lh-add], [data-lh-buy]').forEach((b) =>
      b.addEventListener('click', () => {
        const v = update();
        if (!v?.available) return;
        const quantity = Math.max(
          1,
          Math.floor(Number(container.querySelector('[data-lh-quantity]')?.value) || 1)
        );
        mutate(
          () => add(p, v, quantity, b.hasAttribute('data-lh-buy')),
          container.querySelector('[data-lh-error]'),
          b
        );
      })
    );
    update();
  }
  let quickRequest = 0;
  document.addEventListener('click', async (e) => {
    const trigger = e.target.closest('[data-lh-quick]');
    if (trigger) {
      const token = ++quickRequest;
      const content = quick.querySelector('[data-lh-quick-content]');
      content.textContent = 'Loading…';
      open(quick);
      try {
        const p = await product(trigger.dataset.lhQuick);
        if (token !== quickRequest || !quick.open) return;
        const description = new DOMParser().parseFromString(p.description || '', 'text/html').body
          .textContent;
        content.innerHTML = `<div class="lh-quick-grid"><img class="lh-main-image" src="${escape(p.featured_image)}" alt="${escape(p.title)}"><div><h2>${escape(p.title)}</h2><div data-lh-price></div><p>${escape(description)}</p><div data-lh-picker></div><button type="button" class="lh-commerce-button" data-lh-add>ADD TO CART →</button><p data-lh-error role="alert"></p></div></div>`;
        setupPicker(content, p, true);
      } catch (err) {
        content.textContent = err.message;
      }
    }
    if (e.target.closest('[data-lh-cart-open]')) {
      open(drawer);
      mutate(
        async () => render(await reconcile(await getCart())),
        drawer.querySelector('[data-lh-cart-error]')
      );
    }
    const change = e.target.closest('[data-key][data-qty]');
    if (change && drawer.contains(change))
      mutate(
        async () => {
          await request('cart/change.js', {
            id: change.dataset.key,
            quantity: Number(change.dataset.qty),
          });
          render(await reconcile(await getCart()));
        },
        drawer.querySelector('[data-lh-cart-error]'),
        change
      );
    if (e.target.closest('[data-lh-close]')) close(e.target.closest('dialog'));
    const offer = e.target.closest('[data-lh-code]');

    if (offer && !offer.classList.contains('is-copied')) {
      try {
        await navigator.clipboard.writeText(offer.dataset.lhCode);

        const originalContent = offer.innerHTML;
        const originalLabel = offer.getAttribute('aria-label');

        offer.textContent = 'Copied';
        offer.classList.add('is-copied');
        offer.setAttribute('aria-label', 'Code copied');

        setTimeout(() => {
          offer.innerHTML = originalContent;
          offer.classList.remove('is-copied');

          if (originalLabel) {
            offer.setAttribute('aria-label', originalLabel);
          } else {
            offer.removeAttribute('aria-label');
          }
        }, 2000);
      } catch (error) {
        window.prompt('Copy offer code', offer.dataset.lhCode);
      }
    }
  });
  [quick, drawer].forEach((dialog) =>
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) {
        const r = dialog.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          close(dialog);
      }
    })
  );
  document.querySelectorAll('[data-lh-feature]').forEach(async (section) => {
    try {
      setupPicker(section, await product(section.dataset.handle), false);
    } catch (e) {
      section.querySelector('[data-lh-error]').textContent = e.message;
    }
    const thumbs = [...section.querySelectorAll('[data-lh-image]')];
    let index = 0;
    const show = (i) => {
      if (!thumbs.length) return;
      index = (i + thumbs.length) % thumbs.length;
      const img = section.querySelector('.lh-main-image');
      img.removeAttribute('srcset');
      img.src = thumbs[index].dataset.lhImage;
      thumbs.forEach((b, j) => b.setAttribute('aria-pressed', String(j === index)));
    };
    thumbs.forEach((b, i) => b.addEventListener('click', () => show(i)));
    section.querySelector('[data-lh-prev]').addEventListener('click', () => show(index - 1));
    section.querySelector('[data-lh-next]').addEventListener('click', () => show(index + 1));
  });
  getCart()
    .then(render)
    .catch(() => {});
})();

/**
 * Update featured product quantity and button states.
 */
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-lh-quantity-minus], [data-lh-quantity-plus]');

  if (!button || button.disabled) return;

  const wrapper = button.closest('.lh-quantity');
  const input = wrapper.querySelector('[data-lh-quantity]');
  const minus = wrapper.querySelector('[data-lh-quantity-minus]');

  let quantity = Number(input.value) || 1;

  if (button.hasAttribute('data-lh-quantity-plus')) {
    quantity += 1;
  } else {
    quantity = Math.max(1, quantity - 1);
  }

  input.value = String(quantity).padStart(2, '0');

  minus.disabled = quantity <= 1;

  input.dispatchEvent(new Event('change', { bubbles: true }));
});
