// ============================================================
// SOBRETIEMPO.JS — Orquestador del módulo Sobretiempo
// ============================================================
// No calcula, no valida ni pinta directamente: delega en
// window.SobretiempoModel / SobretiempoValidacion / SobretiempoAPI /
// SobretiempoUI. Coordina el flujo de DOS fases:
//
//   abrir modal (selecciona empleado en Lista de Personal, igual que
//   Horarios) → lista de solicitudes del empleado →
//     ├─ "Nueva solicitud" / "Editar" → FASE 1 (generación de horas)
//     └─ "Registrar descanso" → FASE 2 (descanso compensatorio)
//         → se puede llamar VARIAS veces por solicitud: cada
//           registro se ACUMULA hasta cubrir el total de horas
//           generadas (ej. 21h generadas, 12h hoy, 9h quedan
//           pendientes para otro día). El ESTADO pasa de "Pendiente
//           de descanso" → "Descanso parcial" → "Completo", y recién
//           en "Completo" se cierra la Fase 2 automáticamente.
// ============================================================

let sobretiempoIdEnEdicion = null;   // Fase 1: null = nueva solicitud
let sobretiempoIdParaDescanso = null; // Fase 2: ID_SOLICITUD activo

// ============================================================
// ABRIR / CERRAR MODAL
// ============================================================

window.abrirModalSobretiempo = async function() {
    if (!window.personalSeleccionado) {
        window.toast('⚠️ Primero selecciona un empleado en la Lista de Personal', 'warning');
        return;
    }

    const modal = document.getElementById('modalSobretiempo');
    if (!modal) return;

    sobretiempoIdEnEdicion = null;
    sobretiempoIdParaDescanso = null;
    window.SobretiempoUI.inicializarTipoChips();
    window.SobretiempoUI.inicializarTablaFechas();
    window.SobretiempoUI.limpiarFase1();
    window.SobretiempoUI.setModoFase1(false);
    window.SobretiempoUI.mostrarFormFase1();

    const empleadoInput = document.getElementById('sobretiempoEmpleado');
    if (empleadoInput) empleadoInput.value = window.formatearPersonalSeleccionado(window.personalSeleccionado);

    const dependenciaInput = document.getElementById('sobretiempoDependencia');
// "Lugar de trabajo": "OGL" + tipo de laboratorio del empleado
    // (p. ej. "OGL - Medicina y Ciencias de la Salud"; solo "OGL" si no
    // tiene tipo). Se fija al abrir el modal para este empleado (así no
    // arrastra el valor del empleado anterior) y luego se mantiene al
    // pulsar "Nueva generación de horas". Sigue siendo editable y es el
    // valor que se guarda (DEPENDENCIA) y se exporta a la celda F9.
    if (dependenciaInput) {
        dependenciaInput.value = window.SobretiempoUI.dependenciaPorDefecto();
    }

    modal.style.display = 'flex';
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';

    window.EstadoCarga?.iniciar('sobretiempo');
    await window.sobretiempoCargarLista();
};

window.cerrarModalSobretiempo = function() {
    const modal = document.getElementById('modalSobretiempo');
    if (modal) {
        modal.classList.remove('active');
        modal.style.display = 'none';
    }
    document.body.style.overflow = '';
    sobretiempoIdEnEdicion = null;
    sobretiempoIdParaDescanso = null;
};

// ============================================================
// PANEL "SOLICITUDES DE ESTE EMPLEADO"
// ============================================================

window.sobretiempoCargarLista = async function() {
    const [result, resBanco] = await Promise.all([
        window.SobretiempoAPI.listar(window.personalSeleccionado.CODE),
        window.SobretiempoAPI.listarSolicitudesBanco(window.personalSeleccionado.CODE).catch(() => null)
    ]);
    const registros = (result.success && Array.isArray(result.data)) ? result.data : [];
    const descansosBanco = (resBanco && resBanco.success && Array.isArray(resBanco.data)) ? resBanco.data : [];
    window.sobretiempoDescansosBancoActual = descansosBanco;
    window.sobretiempoRegistrosActual = registros;
    window.EstadoCarga?.finalizar('sobretiempo', registros.length, !!result.success);
    window.SobretiempoUI.renderLista(registros, sobretiempoIdEnEdicion || sobretiempoIdParaDescanso);
    window.SobretiempoResumen.actualizarDatos(registros, descansosBanco);

    const cont = document.getElementById('sobretiempoLista');
    if (!cont) return;

    const porId = id => registros.find(r => r.ID_SOLICITUD === id);
    window.AccionesRegistro.enlazar(cont, {
        // Editar solo si no hay descansos/banco comprometidos; si los hay, se muestra el resumen.
        editar: id => {
            const r = porId(id); if (!r) return;
            const sinDescansos = (r.DESCANSOS || []).length === 0 && parseFloat(r.HORAS_BANCO || 0) <= 0;
            if (r.ESTADO !== 'Completo' && sinDescansos) window.sobretiempoEditarSolicitud(id);
            else window.sobretiempoVerCompleto(r);
        },
        exportar: id => window.SobretiempoResumen.descargarSolicitud(registros, descansosBanco, id),
        correo: id => { const r = porId(id); if (r) window.sobretiempoCorreoAutorizacion(r); },
        eliminar: id => window.sobretiempoAnular(id)
    });
    // Botón «Solicitud» (Excel), igual que en Horarios; reemplaza al icono verde de descarga
    cont.querySelectorAll('[data-solicitud-st]').forEach(btn => {
        btn.addEventListener('click', () => { const r = porId(btn.dataset.solicitudSt); if (r) { window.SobretiempoExportXLSX.generar(r); window.sobretiempoMarcarFormato(r.ID_SOLICITUD); } });
    });
    cont.querySelectorAll('[data-accion="anular-solicitud"]').forEach(btn => {
        btn.addEventListener('click', () => window.sobretiempoAnular(btn.dataset.id));
    });
    cont.querySelectorAll('[data-accion="verificar-ejecucion"]').forEach(btn => {
        btn.addEventListener('click', () => window.sobretiempoVerificarEjecucion(btn.dataset.id));
    });
    cont.querySelectorAll('[data-accion="autorizar-solicitud"]').forEach(btn => {
        btn.addEventListener('click', () => window.sobretiempoCambiarAutorizacion(btn.dataset.id, btn.dataset.estado));
    });
};

// Texto legible de una solicitud (Copiar al portapapeles)
window.sobretiempoTexto = function(r) {
    const f = window.SobretiempoModel.fechaATextoLegible;
    const fechas = (r.FECHAS || []).map(x => `${f(x.fecha)}${x.horaInicio && x.horaFin ? ` ${x.horaInicio}-${x.horaFin}` : ''}${x.horas ? ` (${window.horasHM(x.horas)} h)` : ''}`).join('; ');
    const desc = (r.DESCANSOS || []).map(d => `${f(d.fecha)}${d.horaInicio && d.horaFin ? ` ${d.horaInicio}-${d.horaFin}` : ''}${d.horas ? ` (${window.horasHM(d.horas)} h)` : ''}`).join('; ');
    return window.AccionesRegistro.filasATexto(`Sobretiempo ${r.ID_SOLICITUD} — ${r.EMPLEADO || ''}`, [
        ['Tipo de trabajo', r.TIPO_TRABAJO], ['Lugar de trabajo', r.DEPENDENCIA], ['Fechas', fechas || f(r.FECHA_EJECUCION)], ['Horas', window.horasHM(r.TOTAL_HORAS) + ' h'],
        ['Autorización', window.SobretiempoModel.estadoAut(r)], ['Estado', r.ESTADO], ['Actividades', r.ACTIVIDADES],
        ['Justificación', r.JUSTIFICACION], ['Descansos', desc]]);
};

// ---- Acciones uniformes de las solicitudes de DESCANSO compensatorio ----
function dcFilas(x) {
    const f = window.SobretiempoModel.fechaATextoLegible;
    return [['Trabajador', x.EMPLEADO], ['Solicitud', x.ID_SOLICITUD_DESCANSO], ['Estado', x.ESTADO], ['Horas', window.horasHM(x.TOTAL_HORAS) + ' h'], ['Equivalencia', x.EQUIVALENCIA],
        ['Fechas de descanso', (x.FECHAS_DESCANSO || []).map(d => `${f(d.fecha)}${d.horaInicio && d.horaFin ? ` ${d.horaInicio}-${d.horaFin}` : ''}`).join('; ')],
        ['Horas del banco usadas', (x.SELECCIONES || []).map(s => `${f(s.FECHA_SOBRETIEMPO)} (${s.ID_SOLICITUD_ORIGEN}): ${window.horasHM(s.HORAS_A_UTILIZAR)} h`).join('; ')],
        ['Destinatario', x.DESTINATARIO], ['Observaciones', x.OBSERVACIONES]];
}
window.sobretiempoEnlazarAccionesDescanso = function(cont) {
    const porId = id => (window.sobretiempoSolicitudesBancoActual || []).find(s => s.ID_SOLICITUD_DESCANSO === id);
    window.AccionesRegistro.enlazar(cont, {
        editar: id => window.sobretiempoEditarDescanso(id),
        exportar: id => { const x = porId(id); if (x) window.SobretiempoDescansoXLSX.descargar({ personal: window.personalSeleccionado, fechas: x.FECHAS_DESCANSO || [], id: x.ID_SOLICITUD_DESCANSO }); },
        correo: id => window.sobretiempoGenerarCorreoDescanso(id),
        eliminar: id => window.sobretiempoEliminarDescanso(id)
    });
};
window.sobretiempoEliminarDescanso = async function(id) {
    const x = (window.sobretiempoSolicitudesBancoActual || []).find(s => s.ID_SOLICITUD_DESCANSO === id);
    if (x && x.ESTADO !== 'PENDIENTE') { window.toast('⚠️ Esta solicitud ya fue confirmada como utilizada: no se puede eliminar', 'warning'); return; }
    if (!confirm(`¿Eliminar la solicitud de descanso ${id}? Las horas del banco que tenía comprometidas volverán a estar disponibles.`)) return;
    const r = await window.SobretiempoAPI.eliminarSolicitudBanco(id);
    if (!r.success) { window.toast('❌ ' + (r.message || 'No se pudo eliminar'), 'error'); return; }
    window.toast('🗑️ Solicitud de descanso eliminada', 'success');
    await window.sobretiempoAbrirFase2();
};
// Editar (solo PENDIENTE): fechas propuestas, observaciones y destinatario.
window.sobretiempoEditarDescanso = function(id) {
    const x = (window.sobretiempoSolicitudesBancoActual || []).find(s => s.ID_SOLICITUD_DESCANSO === id);
    if (!x) return;
    if (x.ESTADO !== 'PENDIENTE') { window.toast('⚠️ Esta solicitud ya fue confirmada como utilizada: no se puede editar', 'warning'); return; }
    const m = document.getElementById('modalEditarDescanso'); if (!m) return;
    m.dataset.id = id;
    document.getElementById('edcTitulo').textContent = `Editar solicitud de descanso ${id}`;
    document.getElementById('edcObs').value = x.OBSERVACIONES || '';
    document.getElementById('edcDest').value = x.DESTINATARIO || '';
    const body = document.getElementById('edcFechas');
    body.innerHTML = (x.FECHAS_DESCANSO || []).map(d => `<tr data-ref-ini="${window.esc(d.refrigerioInicio || '')}" data-ref-fin="${window.esc(d.refrigerioFin || '')}">
        <td><input type="date" data-k="fecha" value="${window.esc(String(d.fecha || '').slice(0, 10))}"></td>
        <td><input type="time" data-k="horaInicio" value="${window.esc(d.horaInicio || '')}"></td>
        <td><input type="time" data-k="horaFin" value="${window.esc(d.horaFin || '')}"></td>
        <td><input type="number" step="0.25" min="0" data-k="horas" value="${window.esc(d.horas || '')}" style="width:80px"></td></tr>`).join('');
    m.style.display = 'flex'; m.classList.add('active');
};
window.sobretiempoCerrarEditarDescanso = function() {
    const m = document.getElementById('modalEditarDescanso'); if (m) { m.classList.remove('active'); m.style.display = 'none'; }
};
window.sobretiempoGuardarEditarDescanso = async function() {
    const m = document.getElementById('modalEditarDescanso'), id = m.dataset.id;
    const fechas = Array.from(document.querySelectorAll('#edcFechas tr')).map(tr => {
        const g = k => tr.querySelector(`[data-k="${k}"]`).value;
        return { fecha: g('fecha'), horaInicio: g('horaInicio'), horaFin: g('horaFin'), horas: g('horas'), refrigerioInicio: tr.dataset.refIni || '', refrigerioFin: tr.dataset.refFin || '' };
    }).filter(f => f.fecha);
    if (!fechas.length) { window.toast('⚠️ Indica al menos una fecha de descanso', 'warning'); return; }
    const r = await window.SobretiempoAPI.actualizarSolicitudBanco(id, {
        FECHAS_DESCANSO_JSON: JSON.stringify(fechas), OBSERVACIONES: document.getElementById('edcObs').value.trim(), DESTINATARIO: document.getElementById('edcDest').value.trim() });
    if (!r.success) { window.toast('❌ ' + (r.message || 'No se pudo actualizar'), 'error'); return; }
    window.toast('✅ Solicitud de descanso actualizada', 'success');
    window.sobretiempoCerrarEditarDescanso();
    await window.sobretiempoAbrirFase2();
};

// Correo de la etapa 1: solicitud de autorización de horas de sobretiempo,
// con el formato Excel de la solicitud como adjunto. La aprobación de RR.HH.
// sigue siendo manual (botones de autorización de la lista).
window.sobretiempoCorreoAutorizacion = function(registro) {
    if (!registro || !window.personalSeleccionado) { window.toast('⚠️ No se encontró la solicitud', 'warning'); return; }
    window.sobretiempoMarcarFormato(registro.ID_SOLICITUD);
    window.abrirModalCorreoSobretiempo?.({
        tipo: 'autorizacion',
        personal: window.personalSeleccionado,
        idSolicitud: registro.ID_SOLICITUD,
        justificacion: registro.JUSTIFICACION || '',
        fechas: registro.FECHAS || []
    });
};

// Cambia el estado de aprobación (Pendiente de aprobación → Aprobado por
// RR.HH., o Rechazado). La nota es opcional; cancelar el cuadro
// aborta el cambio.
window.sobretiempoCambiarAutorizacion = async function(idSolicitud, estado) {
    if (!idSolicitud || !estado) return;
    const aviso = estado === 'Aprobado'
        ? `Vas a registrar la APROBACIÓN de RR.HH. de ${idSolicitud}: sus horas pasarán a estar disponibles en el banco.\n\nNota opcional (ej. N.º de documento de RR.HH.):`
        : estado === 'Derivado a RR.HH.'
            ? `Confirma que el formato de ${idSolicitud} ya fue impreso, firmado y sellado por el jefe directo y entregado en físico a la Dirección de Recursos Humanos.\n\nNota opcional (ej. fecha de entrega o cargo de recepción):`
            : `Cambiar ${idSolicitud} a "${estado}".\n\nNota opcional:`;
    const nota = window.prompt(aviso, '');
    if (nota === null) return;

    const result = await window.SobretiempoAPI.cambiarAutorizacion(idSolicitud, estado, (nota || '').trim());
    if (!result.success) {
        window.toast('❌ ' + (result.message || 'No se pudo cambiar la autorización'), 'error');
        return;
    }
    window.toast(`✅ ${idSolicitud}: ${estado}`, 'success');
    await window.sobretiempoCargarLista();
    if (sobretiempoIdParaDescanso === '__BANCO__') await window.sobretiempoAbrirFase2();
};

// ---- Conformidad única (v136) ----
// Formato generado/impreso: se recuerda en el servidor (FLUJO.formato) y, por si el servidor aún no está
// actualizado, también en este navegador. Editar la solicitud reinicia la marca (hay que imprimir de nuevo).
const claveFormato_ = id => 'sobretiempo_formato_' + id;
window.sobretiempoFormatoGenerado = function(r) {
    if (r && r.FLUJO && r.FLUJO.formato) return true;
    try { return !!localStorage.getItem(claveFormato_(r.ID_SOLICITUD)); } catch (e) { return false; }
};
window.sobretiempoMarcarFormato = async function(id) {
    if (!id) return;
    try { localStorage.setItem(claveFormato_(id), new Date().toISOString()); } catch (e) {}
    try { await window.SobretiempoAPI.registrarPaso(id, 'FORMATO', ''); } catch (e) {}
    if (typeof window.sobretiempoCargarLista === 'function') await window.sobretiempoCargarLista();
};
// Anular una solicitud (v126): no la borra; queda en el historial con motivo, fecha y usuario.
// Si sus horas ya estaban comprometidas o utilizadas en el banco, esas horas dejan de contar.
window.sobretiempoAnular = async function(idSolicitud) {
    const r = (window.sobretiempoRegistrosActual || []).find(x => x.ID_SOLICITUD === idSolicitud);
    const usaBanco = r && parseFloat(r.HORAS_BANCO || 0) > 0;
    const aviso = `Vas a ANULAR ${idSolicitud}.` + (usaBanco
        ? `\n\nSus ${window.horasHM(r.HORAS_BANCO)} h ya están comprometidas o utilizadas en el banco: dejarán de contar y las solicitudes de descanso que dependan solo de ellas quedarán anuladas.`
        : '') + `\n\nEsta acción no se puede deshacer y la solicitud dejará de mostrarse en la lista (el motivo queda guardado en la base de datos). Escribe el motivo (obligatorio):`;
    const motivo = window.prompt(aviso, '');
    if (motivo === null) return;
    if (motivo.trim().length < 5) { window.toast('⚠️ El motivo es obligatorio (mínimo 5 caracteres)', 'warning'); return; }
    const res = await window.SobretiempoAPI.anular(idSolicitud, motivo.trim());
    if (!res.success) { window.toast('❌ ' + (res.message || 'No se pudo anular'), 'error'); return; }
    window.toast(`✅ ${idSolicitud} anulada y retirada de la lista`, 'success');

    // v140: al anular, el módulo vuelve a su estado original (como si la solicitud nunca se hubiera propuesto).
    const bancoAbierto = sobretiempoIdParaDescanso === '__BANCO__';
    // a) Quitar la solicitud anulada de todo el estado en memoria (lista y banco).
    window.sobretiempoRegistrosActual = (window.sobretiempoRegistrosActual || []).filter(x => x.ID_SOLICITUD !== idSolicitud);
    window.sobretiempoBancoActual = (window.sobretiempoBancoActual || []).filter(x => x.ID_SOLICITUD_ORIGEN !== idSolicitud);
    // b) Si el formulario de generación estaba editando esa solicitud, soltarla: ya no admite cambios.
    if (sobretiempoIdEnEdicion === idSolicitud) {
        sobretiempoIdEnEdicion = null;
        window.SobretiempoUI.limpiarFase1();
        window.SobretiempoUI.setModoFase1(false);
    }
    await window.sobretiempoCargarLista();
    if (bancoAbierto && (window.sobretiempoRegistrosActual || []).length) {
        // El banco sigue abierto: se recarga sin las horas de la solicitud anulada.
        await window.sobretiempoAbrirFase2();
    } else {
        // Sin banco abierto (o sin solicitudes): formulario de generación limpio y habilitado para proponer nuevos días.
        sobretiempoIdParaDescanso = null;
        window.sobretiempoBancoActual = null;
        window.SobretiempoUI.ocultarFormFase2();
        window.SobretiempoUI.limpiarFase1();
        window.SobretiempoUI.setModoFase1(false);
    }
};

// Verificación de Control de Asistencia (Sección III del F-30.01, paso 8 del P-30):
// horas efectivamente trabajadas según el registro biométrico y si corresponde
// compensación o pago. Las horas ya suman al banco desde la autorización de SRYBS.
window.sobretiempoVerificarEjecucion = async function(idSolicitud) {
    const r = (window.sobretiempoRegistrosActual || []).find(x => x.ID_SOLICITUD === idSolicitud);
    const previa = r && r.VERIFICACION;
    const horas = window.prompt(`Control de Asistencia — ${idSolicitud}\n\nHoras efectivas trabajadas según el registro biométrico (ej. 2.5). Las horas autorizadas fueron ${r ? window.horasHM(r.TOTAL_HORAS) : '?'} h:`, previa ? previa.horasEfectivas : (r ? r.TOTAL_HORAS : ''));
    if (horas === null) return;
    if (!(parseFloat(String(horas).replace(',', '.')) >= 0)) { window.toast('⚠️ Indica un número de horas válido', 'warning'); return; }
    const dest = window.prompt('¿Corresponde Compensación (descanso) o Pago?\n\nEscribe: Compensación o Pago', previa ? previa.destino : 'Compensación');
    if (dest === null) return;
    const destino = /^p/i.test(dest.trim()) ? 'Pago' : /^c/i.test(dest.trim()) ? 'Compensación' : '';
    if (!destino) { window.toast('⚠️ Escribe Compensación o Pago', 'warning'); return; }
    const obs = window.prompt('Observaciones (opcional):', previa ? (previa.observaciones || '') : '');
    if (obs === null) return;
    // v157: si el servidor aún es de una versión anterior y la solicitud figura sin aprobar, se aprueba sola antes de verificar.
    if (r && r.ESTADO_AUTORIZACION && r.ESTADO_AUTORIZACION !== 'Aprobado' && r.ESTADO_AUTORIZACION !== 'Rechazado') {
        const ap = await window.SobretiempoAPI.cambiarAutorizacion(idSolicitud, 'Aprobado', 'Aprobación automática al verificar la ejecución');
        if (!ap.success) { window.toast('❌ ' + (ap.message || 'No se pudo aprobar la solicitud'), 'error'); return; }
    }
    const res = await window.SobretiempoAPI.registrarVerificacion(idSolicitud, String(horas).replace(',', '.'), destino, (obs || '').trim());
    if (!res.success) { window.toast('❌ ' + (res.message || 'No se pudo registrar la verificación'), 'error'); return; }
    window.toast(`✅ ${idSolicitud}: ejecución verificada, horas en el banco`, 'success');
    await window.sobretiempoCargarLista();
};

// Vuelve a abrir el correo de una solicitud de descanso ya guardada
// (usa el detalle guardado en la base, no necesita volver a llenar nada).
window.sobretiempoGenerarCorreoDescanso = function(idSolicitudDescanso) {
    const x = (window.sobretiempoSolicitudesBancoActual || []).find(s => s.ID_SOLICITUD_DESCANSO === idSolicitudDescanso);
    if (!x || !window.personalSeleccionado) {
        window.toast('⚠️ No se encontró la solicitud de descanso', 'warning');
        return;
    }
    const fechas = x.FECHAS_DESCANSO || [];
    if (fechas.some(f => !f.horaInicio || !f.horaFin)) {
        window.toast('⚠️ Esta solicitud es anterior a la v57: no tiene guardadas las horas del descanso. Complétalas a mano en el correo.', 'warning');
    }
    window.abrirModalCorreoSobretiempo?.({
        personal: window.personalSeleccionado,
        idSolicitudDescanso: x.ID_SOLICITUD_DESCANSO,
        selecciones: x.SELECCIONES || [],
        fechasDescanso: fechas,
        destinatario: x.DESTINATARIO || '',
        observaciones: x.OBSERVACIONES || ''
    });
};

window.sobretiempoNuevaSolicitud = function() {
    sobretiempoIdEnEdicion = null;
    window.SobretiempoUI.limpiarFase1();
    window.SobretiempoUI.setModoFase1(false);
    window.SobretiempoUI.ocultarFormFase2();
    sobretiempoIdParaDescanso = null;
    window.sobretiempoCargarLista();
};

// Muestra un resumen de solo lectura de una solicitud ya Completa
// (no tiene sentido reabrir Fase 1: ya no es editable una vez que
// tiene algún descanso registrado, ver updateSobretiempo en el backend).
window.sobretiempoVerCompleto = function(registro) {
    const M = window.SobretiempoModel;
    window.toast(
        `📋 ${registro.ID_SOLICITUD}: ${registro.TIPO_TRABAJO}, ${registro.TOTAL_HORAS}h generadas — ` +
        `${registro.TOTAL_HORAS_EFECTIVAS}h de descanso compensadas en ${(registro.DESCANSOS || []).length} registro(s)`,
        'info'
    );
};

// ============================================================
// FASE 1 — GENERACIÓN DE HORAS
// ============================================================

window.sobretiempoEditarSolicitud = async function(idSolicitud) {
    const result = await window.SobretiempoAPI.obtener(idSolicitud);
    if (!result.success || !result.data) {
        window.toast('❌ ' + (result.message || 'No se pudo cargar la solicitud'), 'error');
        return;
    }

    sobretiempoIdEnEdicion = idSolicitud;
    window.SobretiempoUI.ocultarFormFase2();
    window.SobretiempoUI.pintarFase1(result.data);
    window.SobretiempoUI.setModoFase1(true);
    window.SobretiempoUI.mostrarErrorFase1('');

    await window.sobretiempoCargarLista();
    window.toast(`✏️ Editando solicitud ${idSolicitud}`, 'success');
};

window.guardarSobretiempoFase1 = async function() {
    window.SobretiempoUI.mostrarErrorFase1('');

    if (!window.personalSeleccionado) {
        window.toast('⚠️ No hay empleado seleccionado', 'error');
        return;
    }

    const datos = window.SobretiempoUI.leerFase1();
    const incompletas = window.SobretiempoUI.horasIncompletas();
    const errores = incompletas.length
        ? incompletas
        : window.SobretiempoValidacion.validarFase1({ personal: window.personalSeleccionado, ...datos });
    if (errores.length > 0) {
        const texto = 'Falta completar: ' + errores.join('; ');
        window.SobretiempoUI.mostrarErrorFase1(texto);
        window.toast('⚠️ ' + texto, 'error');
        return;
    }

    // Aviso por anticipación mínima (INS-DRH-P-30): no bloquea, pide confirmar.
    const avisoAnt = window.SobretiempoValidacion.avisoAnticipacion(datos);
    if (avisoAnt && !confirm(avisoAnt + '\n\n¿Deseas guardar la solicitud de todos modos?')) return;

    // Aviso por regla 6.2.2 (feriados): no bloquea, pide confirmar.
    const avisoFer = window.SobretiempoValidacion.avisoFeriado(datos);
    if (avisoFer && !confirm(avisoFer + '\n\n¿Deseas guardar la solicitud de todos modos?')) return;

    // v140: si el formulario apuntaba a una solicitud que ya no está activa (anulada), se guarda como nueva.
    if (sobretiempoIdEnEdicion && !(window.sobretiempoRegistrosActual || []).some(r => r.ID_SOLICITUD === sobretiempoIdEnEdicion)) {
        sobretiempoIdEnEdicion = null;
        window.SobretiempoUI.setModoFase1(false);
    }
    const payload = window.SobretiempoModel.construirPayloadFase1({
        personal: window.personalSeleccionado,
        ...datos,
        idSolicitud: sobretiempoIdEnEdicion
    });

    const btn = document.getElementById('sobretiempoBtnFase1');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...'; }

    try {
        const result = sobretiempoIdEnEdicion
            ? await window.SobretiempoAPI.actualizar(sobretiempoIdEnEdicion, payload)
            : await window.SobretiempoAPI.crear(payload);

        if (result.success) {
            window.toast(sobretiempoIdEnEdicion
                ? '✅ Solicitud actualizada correctamente'
                : '✅ Registrado y aprobado. Descarga la solicitud con "Solicitud". Las horas suman al banco al verificar la ejecución.', 'success');
            const eraNueva = !sobretiempoIdEnEdicion;
            if (!eraNueva) { try { localStorage.removeItem(claveFormato_(sobretiempoIdEnEdicion)); } catch (e) {} }
            sobretiempoIdEnEdicion = null;
            window.SobretiempoUI.limpiarFase1();
            window.SobretiempoUI.setModoFase1(false);
            await window.sobretiempoCargarLista();
            // v136: al guardar ya no se abre el correo; el formato queda disponible con el botón "Solicitud" (Excel)
            // y el correo se abre solo si el usuario pulsa su icono.
        } else {
            window.toast('❌ ' + (result.message || 'No se pudo guardar la solicitud'), 'error');
        }
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-check"></i> <span id="sobretiempoBtnFase1Texto">' + (sobretiempoIdEnEdicion ? 'Actualizar solicitud' : 'Guardar solicitud') + '</span>'; }
    }
};

// ============================================================
// FASE 2 — BANCO DE HORAS DE SOBRETIEMPO
// ============================================================
window.sobretiempoAbrirFase2 = async function() {
    if (!window.personalSeleccionado) {
        window.toast('⚠️ Primero selecciona un empleado', 'warning');
        return;
    }
    sobretiempoIdParaDescanso = '__BANCO__';
    window.SobretiempoUI.mostrarFormFase2();
    const jornada = parseFloat(window.personalSeleccionado?.JORNADA_DIARIA || window.personalSeleccionado?.HORAS_JORNADA_DIARIA || 8) || 8;
    const [bancoResult, solicitudesResult] = await Promise.all([
        window.SobretiempoAPI.obtenerBanco(window.personalSeleccionado.CODE),
        window.SobretiempoAPI.listarSolicitudesBanco(window.personalSeleccionado.CODE)
    ]);
    if (!bancoResult.success) {
        window.toast('❌ ' + (bancoResult.message || 'No se pudo cargar el banco de horas'), 'error');
        return;
    }
    // v140: defensa extra: el banco solo muestra horas de solicitudes activas (las anuladas no aparecen aunque el servidor aún las devuelva).
    const idsActivos = new Set((window.sobretiempoRegistrosActual || []).map(r => r.ID_SOLICITUD));
    window.sobretiempoBancoActual = (bancoResult.data || []).filter(x => !Array.isArray(window.sobretiempoRegistrosActual) || idsActivos.has(x.ID_SOLICITUD_ORIGEN));
    window.sobretiempoSolicitudesBancoActual = solicitudesResult.success ? (solicitudesResult.data || []) : [];
    const horasPorAutorizar = (window.sobretiempoRegistrosActual || [])
        .filter(r => window.SobretiempoModel.estadoAut(r) === 'Aprobado' && !window.SobretiempoModel.enBanco(r))
        .reduce((a, r) => a + (parseFloat(r.TOTAL_HORAS) || 0), 0);
    window.SobretiempoUI.renderBancoHoras(window.sobretiempoBancoActual, window.sobretiempoSolicitudesBancoActual, jornada, horasPorAutorizar);
};

window.sobretiempoCancelarFase2 = function() {
    sobretiempoIdParaDescanso = null;
    window.sobretiempoBancoActual = null;
    window.SobretiempoUI.ocultarFormFase2();
    window.sobretiempoCargarLista();
};

// Control de Asistencia confirma que el descanso ya se tomó: marca
// esa solicitud DC-xxxxxx como COMPLETADO y libera sus horas del
// banco (pasan de "comprometidas" a "utilizadas").
window.sobretiempoCompletarDescansoBanco = async function(idSolicitudDescanso) {
    if (!idSolicitudDescanso) return;
    const confirmado = confirm(`¿Confirmas que el descanso de la solicitud ${idSolicitudDescanso} ya fue tomado?\n\nSe marcará como COMPLETADO y sus horas quedarán como utilizadas en el banco de horas.`);
    if (!confirmado) return;
    try {
        const result = await window.SobretiempoAPI.completarSolicitudBanco(idSolicitudDescanso);
        if (result.success) {
            window.toast(`✅ ${idSolicitudDescanso} marcada como completada`, 'success');
            if (window.personalSeleccionado) await window.sobretiempoAbrirFase2();
        } else {
            window.toast('❌ ' + (result.message || 'No se pudo actualizar la solicitud'), 'error');
        }
    } catch (e) {
        window.toast('❌ Error al actualizar la solicitud', 'error');
    }
};

window.guardarSobretiempoFase2 = async function() {
    window.SobretiempoUI.mostrarErrorFase2('');
    if (!window.personalSeleccionado) return;

    const datos = window.SobretiempoUI.leerBancoHoras();
    if (!datos.fechasDescanso.length) {
        const msg='Indica al menos una fecha propuesta para el descanso.';
        window.SobretiempoUI.mostrarErrorFase2(msg); window.toast('⚠️ '+msg,'error'); return;
    }
    if (!datos.selecciones.length) {
        const msg='Indica el horario de tu descanso (desde y hasta): de ahí sale el total de horas a descontar del banco.';
        window.SobretiempoUI.mostrarErrorFase2(msg); window.toast('⚠️ '+msg,'error'); return;
    }

    const vb = window.SobretiempoValidacion.validarBanco({ selecciones: datos.selecciones, fechasDescanso: datos.fechasDescansoDetalle });
    if (vb.errores.length) {
        const msg = 'Revisa el descanso: ' + vb.errores.join('; ');
        window.SobretiempoUI.mostrarErrorFase2(msg); window.toast('⚠️ ' + msg, 'error'); return;
    }

    const fechas=datos.fechasDescanso.join(', ');
    const confirmado=confirm(`RESUMEN DE SOLICITUD\n\nHoras de descanso a descontar del banco: ${window.horasHM(datos.total)} h\nEquivalencia: ${datos.equivalencia}\nFecha(s) propuesta(s): ${fechas}\n\n¿Deseas generar la solicitud?`);
    if (!confirmado) return;

    // P-31, 6.4.3: la solicitud debe presentarse con al menos 2 días hábiles de anticipación (aviso, no bloquea).
    try {
        const hoy = new Date(), hoyISO = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
        const minimo = window.SobretiempoModel.sumarDiasHabiles(hoyISO, 2);
        const temprana = (datos.fechasDescansoDetalle || []).map(f => String(f.fecha || '').slice(0, 10)).filter(Boolean).sort()[0];
        if (temprana && temprana < minimo) window.toast(`⚠️ El procedimiento pide presentar la solicitud con 2 días hábiles de anticipación (desde el ${window.SobretiempoModel.fechaATextoLegible(minimo)}). Si no, RR.HH. puede reprogramar la fecha.`, 'warning');
    } catch (e) {}
    const btn=document.getElementById('sobretiempoBtnFase2');
    if(btn){btn.disabled=true;btn.innerHTML='<i class="fas fa-spinner fa-spin"></i> Generando...';}
    try {
        const payload=window.SobretiempoModel.construirPayloadBanco({
            personal:window.personalSeleccionado,
            selecciones:datos.selecciones,
            fechasDescanso:datos.fechasDescansoDetalle,
            equivalencia:datos.equivalencia,
            observaciones:datos.observaciones,
            destinatario:datos.destinatario
        });
        const result=await window.SobretiempoAPI.crearSolicitudBanco(payload);
        if(result.success){
            window.toast(`✅ Solicitud ${result.data?.ID_SOLICITUD_DESCANSO || ''} creada. ${window.horasHM(datos.total)} h quedaron comprometidas en el banco. El formato F-31.01 se descargó; el correo se genera con el icono de correo de la solicitud.`, 'success');
            // v156: al generar la solicitud también se genera el formato INS-DRH-F-31.01 (Sección I llena).
            window.SobretiempoDescansoXLSX.descargar({ personal: window.personalSeleccionado, fechas: datos.fechasDescansoDetalle, id: result.data?.ID_SOLICITUD_DESCANSO });
            // El correo ya no se abre al generar: es una etapa posterior (icono de correo en "Solicitudes de descanso ya generadas").
            await window.sobretiempoAbrirFase2();
            await window.sobretiempoCargarLista();
        } else {
            window.toast('❌ '+(result.message||'No se pudo crear la solicitud'),'error');
            window.SobretiempoUI.mostrarErrorFase2(result.message||'No se pudo crear la solicitud');
        }
    } finally {
        if(btn){btn.disabled=false;btn.innerHTML='<i class="fas fa-paper-plane"></i> Generar solicitud';}
    }
};

// Fase 2 ahora es un banco de horas. No se elimina ni se edita un
// descanso individual desde la fila de Fase 1: los consumos tienen
// su propia trazabilidad en BD_SOBRETIEMPO_MOVIMIENTOS.

// v137: se retiró «Eliminar solicitud»; las solicitudes se dan de baja con «Anular» (motivo + historial).
