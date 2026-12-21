// ============================================================
// PLANTILLA-XLSX.JS — Utilidad común para llenar formatos oficiales (.xlsx) en el navegador.
// La plantilla y su mapa de celdas viven en templates/ (archivo .xlsx + .mapa.json). Se descargan una
// sola vez por sesión, se verifica que sigan siendo el formato esperado y se escribe solo en celdas
// existentes (se conservan logo, bordes y estilos del formato oficial).
// Uso: const p = await PlantillaXLSX.abrir(ruta_mapa); p.poner(p.mapa.celdas.trabajador, 'Nombre'); await p.exportar();
// ============================================================
window.PlantillaXLSX = (function() {
    const cache = {};   // ruta del mapa -> { mapa, bytes }

    const xmlEsc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    // Escribe un texto en una celda existente (conserva su estilo). Devuelve el XML modificado.
    function ponerCelda(xml, ref, texto) {
        const re = new RegExp('<c r="' + ref + '"([^>]*?)(/>|>.*?</c>)', 's');
        if (!re.test(xml)) throw new Error('La celda ' + ref + ' no existe en la plantilla');
        return xml.replace(re, (m, attrs) => {
            attrs = attrs.replace(/\s+t="[^"]*"/, '');
            return `<c r="${ref}"${attrs} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(texto)}</t></is></c>`;
        });
    }

    async function descargar(url) {
        const r = await fetch(url);
        if (!r.ok) throw new Error('No se pudo leer ' + url.split('?')[0] + ' (' + r.status + ')');
        return r;
    }

    async function abrir(rutaMapa) {
        if (!window.JSZip) throw new Error('No se pudo cargar JSZip. Revisa tu conexión.');
        if (!cache[rutaMapa]) {
            const mapa = await (await descargar(rutaMapa)).json();
            const bytes = await (await descargar(mapa.archivo + '?v=' + encodeURIComponent(mapa.version))).arrayBuffer();
            cache[rutaMapa] = { mapa, bytes };
        }
        const { mapa, bytes } = cache[rutaMapa];
        const zip = await window.JSZip.loadAsync(bytes);
        // Guarda contra plantillas editadas o reemplazadas por error: si faltan los rótulos esperados,
        // no se escribe nada (evita llenar celdas equivocadas en silencio).
        const textos = zip.file('xl/sharedStrings.xml') ? await zip.file('xl/sharedStrings.xml').async('string') : '';
        const faltan = (mapa.textosEsperados || []).filter(t => !textos.includes(t));
        if (faltan.length) throw new Error('La plantilla no coincide con el mapa; faltan: ' + faltan.join(', '));
        let xml = await zip.file(mapa.hoja).async('string');
        return {
            mapa,
            poner(ref, texto) { xml = ponerCelda(xml, ref, texto); },
            async exportar() {
                zip.file(mapa.hoja, xml);
                return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
            }
        };
    }

    return { abrir, ponerCelda };
})();
