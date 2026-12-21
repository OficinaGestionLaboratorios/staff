// ============================================================
// SOBRETIEMPO-DESCANSO-XLSX.JS — Formato INS-DRH-F-31.01
// "Solicitud de Compensación de Trabajo en sobretiempo, feriado y descanso semanal obligatorio"
// (Anexo 01 del procedimiento INS-DRH-P-31). Se llena en el navegador a partir de la plantilla oficial
// en templates/ (conserva logo, bordes y estilos) con los datos de la solicitud de descanso del banco de horas.
// Solo se llena la SECCIÓN I (trabajador). Las secciones II y III las completan Control de Asistencia y SRYBS.
// Para actualizar el formato: reemplazar el .xlsx de templates/ y, si cambian las celdas, editar el .mapa.json.
// ============================================================
window.SobretiempoDescansoXLSX = (function() {
    const RUTA_MAPA = 'templates/INS-DRH-F-31.01_Solicitud_compensacion.mapa.json?v=1';

    const fechaDMA = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || ''); };

    function nombreTrabajador(p) {
        const n = window.formatearPersonalSeleccionado ? window.formatearPersonalSeleccionado(p) : [p?.NOMBRES, p?.APELLIDOS].filter(Boolean).join(' ');
        return String(n || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
    }

    // d = { personal, fechas:[{fecha, horaInicio, horaFin, horas}], id (opcional, para el nombre del archivo) }
    async function generar(d) {
        const fechas = (d.fechas || []).slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
        if (!d.personal || !fechas.length) { window.toast('⚠️ Faltan datos del descanso para llenar el formato', 'warning'); return false; }
        try {
            const p = await window.PlantillaXLSX.abrir(RUTA_MAPA);
            const C = p.mapa.celdas, FILAS = p.mapa.filasFechas, K = p.mapa.columnasFecha;
            const dep = window.SobretiempoUI && window.SobretiempoUI.dependenciaPorDefecto ? window.SobretiempoUI.dependenciaPorDefecto() : '';
            p.poner(C.trabajador, nombreTrabajador(d.personal));
            p.poner(C.idPersonal, d.personal.ID_PERSONAL || '');
            p.poner(C.dependencia, dep);
            fechas.slice(0, FILAS.length).forEach((f, i) => {
                const r = FILAS[i];
                p.poner(K.fecha + r, fechaDMA(f.fecha));
                p.poner(K.horaInicio + r, f.horaInicio || '');
                p.poner(K.horaFin + r, f.horaFin || '');
                p.poner(K.horas + r, window.horasHM(f.horas || 0) + ' h');
            });
            const total = fechas.reduce((a, f) => a + (parseFloat(f.horas) || 0), 0);
            p.poner(C.totalHoras, window.horasHM(total) + ' h');
            const base64 = await p.exportar();
            const limpio = nombreTrabajador(d.personal).replace(/[^\w\-À-ÿ]+/g, '_');
            const filename = `INS-DRH-F-31.01_Solicitud_de_descanso${d.id ? '_' + d.id : ''}_${limpio}.xlsx`;
            return { filename, base64, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', excedeFilas: fechas.length > FILAS.length };
        } catch (e) {
            console.error(e); window.toast('❌ No se pudo generar el formato F-31.01 (' + (e && e.message ? e.message : 'error') + ')', 'error'); return false;
        }
    }

    // Genera y descarga el formato.
    async function descargar(d) {
        const r = await generar(d);
        if (!r) return false;
        window.descargarArchivoBinario(r.filename, r.base64, r.mimeType);
        window.toast(r.excedeFilas
            ? '📥 Formato F-31.01 generado. Ojo: el formato admite 6 fechas; las demás están en el correo'
            : '📥 Formato F-31.01 generado — Sección I lista para imprimir y firmar', r.excedeFilas ? 'warning' : 'success');
        return true;
    }
    return { generar, descargar };
})();
