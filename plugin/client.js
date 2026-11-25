;(() => {
  const name = 'dsh-pet-ai-girls';
  function apply(ctx) {
    ctx.effect(() => {
      let closed = false;
      let dispose;
      const base = new URL(name + '/', document.baseURI);
      void import(new URL('overlay.js', base).href).then(({ mount }) => {
        if (!closed) dispose = mount(base);
      }).catch((error) => console.warn('[' + name + ']', error.message));
      return () => { closed = true; dispose?.(); };
    }, name + ': browser pet');
  }
  window.__ModuleLoader__.load({ id: name, factory: () => ({ apply, inject: [], name }) });
})();
