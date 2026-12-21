// ============================================================
// CONFIGURACIÓN DE LA BASE DE DATOS
// ============================================================

// ============================================================
// SPREADSHEET: detección automática (portable entre cuentas)
// ============================================================
// Antes este archivo dependía de un SPREADSHEET_ID fijo, lo que
// obligaba a editar código cada vez que el proyecto se movía o se
// copiaba a otra cuenta de Google (típico al migrar de una hoja de
// una organización a una cuenta personal). Como este .gs vive
// "atado" (bound) al propio Spreadsheet -se abre desde Extensiones
// → Apps Script del mismo Sheet-, se puede detectar automáticamente
// con SpreadsheetApp.getActiveSpreadsheet(), sin necesidad de ID.
//
// SPREADSHEET_ID_FALLBACK solo se usa si por alguna razón el script
// se ejecuta como proyecto independiente (standalone, no atado a
// ningún Sheet) y getActiveSpreadsheet() no encuentra nada. Déjalo
// vacío si no lo necesitas.
const SPREADSHEET_ID_FALLBACK = '';

function getSpreadsheet() {
  const activo = SpreadsheetApp.getActiveSpreadsheet();
  if (activo) return activo;

  if (SPREADSHEET_ID_FALLBACK) {
    return SpreadsheetApp.openById(SPREADSHEET_ID_FALLBACK);
  }

  throw new Error('No se pudo detectar el Spreadsheet. Este script debe estar vinculado a un Sheet (Extensiones → Apps Script), o definir SPREADSHEET_ID_FALLBACK.');
}

// ============================================================
// MÓDULOS DE DATOS
// ============================================================
// PERSONAL    -> hoja "tabla"          (getEmployees/createEmployee/...)
// HORARIOS    -> hoja "BD_HORARIOS"    (getHorariosAgrupados/createHorario/...)
// VACACIONES  -> hoja "BD_VACACIONES"  (ver Codigo_Vacaciones.gs)
// Son hojas completamente independientes: un error en la lógica de
// un módulo nunca puede corromper el CRUD de los demás.
// ============================================================
const SHEET_NAME = 'tabla';
const HORARIOS_SHEET_NAME = 'BD_HORARIOS';

// ============================================================
// SEGURIDAD - API KEY (defensa en profundidad, ver también el
// bloque "LOGIN / SESIONES / AUDITORÍA" más abajo)
// ============================================================
// Clave compartida que el frontend debe enviar en el parámetro
// "key" para poder CREAR, ACTUALIZAR o ELIMINAR registros. Desde que
// se agregó el login (más abajo), la lectura YA NO está abierta:
// TODA acción exige además una sesión válida. Esta API_KEY queda
// como una segunda capa sobre las escrituras.
//
// IMPORTANTE: cambia este valor por uno propio y no lo publiques
// en repositorios públicos.
// ============================================================
const API_KEY = 'wleong';

// Módulo Vacaciones agregado al final de la lista: createVacacion /
// updateVacacion / deleteVacacion modifican BD_VACACIONES, y
// registrarGoceVacacion / eliminarGoceVacacion modifican el arreglo
// de goces embebido dentro de esa misma fila — las cuatro son
// escrituras y por tanto exigen la API key igual que el resto.
const WRITE_ACTIONS = ['create', 'update', 'delete',
  // Historial de contratos (ver Codigo_Contratos.gs)
  'createContrato', 'updateContrato', 'deleteContrato', 'corregirVinculacion', 'migrarContratos', 'reordenarContratos',
  'createHorario', 'updateHorario', 'deleteHorario',
  'createSobretiempo', 'updateSobretiempo', 'registrarDescansoSobretiempo', 'deleteSobretiempo','eliminarDescansoSobretiempo','crearSolicitudDescansoBanco','completarDescansoBanco','cambiarAutorizacionSobretiempo','registrarVerificacionSobretiempo','anularSolicitudSobretiempo','registrarPasoSobretiempo','createPermiso', 'updatePermiso', 'deletePermiso',
  'createVacacion', 'updateVacacion', 'deleteVacacion', 'registrarGoceVacacion', 'eliminarGoceVacacion', 'createLicencia', 'deleteLicencia', 'createDescansoMedico', 'deleteDescansoMedico', 'sendDescansoMedicoCorreo',
  // v84: base de correos y ediciones nuevas
  'registrarCorreosUso', 'importarCorreos', 'saveCorreo', 'deleteCorreo', 'updateLicencia', 'updateDescansoMedico', 'updateSolicitudDescansoBanco', 'deleteSolicitudDescansoBanco',
  // PORTAL PERSONAL: el propio trabajador guardando sus datos también
  // pasa por la API_KEY, igual que el resto de escrituras.
  'actualizarMisDatos',
  // PROPUESTAS del personal (bandeja temporal, ver Codigo_Propuestas.gs)
  'crearPropuesta', 'cancelarPropuesta', 'editarPropuesta', 'eliminarPropuesta', 'resolverPropuesta',
  // Configuración de campos del Portal de Autoactualización (ícono de
  // ajustes en Gestión Personal): cambia qué puede editar/ver el
  // trabajador, así que se trata como escritura sensible.
  'setConfigCamposPortal',
  // Gestión de Usuarios (crear/editar/activar-desactivar cuentas de
  // BD_USUARIOS): además de exigir sesión con ROL = "admin" (ver
  // requerirAdmin_ más abajo), pasan por la API key como cualquier
  // otra escritura sensible.
  'crearUsuario', 'actualizarUsuario',
  // v86: eliminación definitiva de una cuenta (solo admin, solo cuentas inactivas)
  'eliminarUsuario'];

// ============================================================
// SEGURIDAD - LOGIN / SESIONES / AUDITORÍA
// ============================================================
// A partir de esta versión, TODA acción (incluida la simple lectura
// "list"/"listHorarios") exige haber iniciado sesión. El login se
// valida contra la hoja BD_USUARIOS (se autogenera con un usuario
// "admin" de ejemplo la primera vez que se usa - ver getUsersSheet).
//
// El "token" de sesión que recibe el frontend tras un login exitoso
// se guarda en CacheService (memoria del lado servidor, nunca en la
// hoja), con una duración máxima de SESSION_DURATION_SEC segundos.
// Pasado ese tiempo, o si se llama a "logout", el token deja de ser
// válido y hay que volver a iniciar sesión.
//
// IMPORTANTE: cambia la contraseña del usuario "admin" de ejemplo
// apenas despliegues esto (usa la acción "cambiarPassword" desde la
// propia interfaz, en el menú de usuario).
// ============================================================
const USERS_SHEET_NAME = 'BD_USUARIOS';
const AUDIT_SHEET_NAME = 'BD_AUDITORIA';
const SESSION_DURATION_SEC = 6 * 60 * 60; // 6 horas
const SESSION_CACHE_PREFIX = 'sess_';

// PERMISOS: columna nueva con un JSON de la forma
// {"personal":{"ver":true,"crear":false,...}, "horarios":{...}, ...}
// (ver PERMISOS_MODULOS más abajo para el catálogo completo de
// módulos/acciones — debe reflejar exactamente
// js/usuarios/permisos-config.js del frontend). Solo tiene efecto
// para ROL = "usuario": un "admin" siempre tiene acceso total,
// ver tienePermisoAccion_.
const USERS_HEADERS = ['USUARIO', 'SALT', 'PASSWORD_HASH', 'NOMBRE', 'ROL', 'ACTIVO', 'FECHA_CREACION', 'ULTIMO_ACCESO', 'PERMISOS'];
const AUDIT_HEADERS = ['FECHA', 'USUARIO', 'ACCION', 'MODULO', 'DETALLE', 'ID_AFECTADO'];

// ============================================================
// PERMISOS DE ACCESO GRANULARES (checkboxes por módulo/acción)
// ============================================================
// Catálogo de módulos y, para cada uno, qué acciones existen.
// MISMA estructura que window.MODULOS_PERMISOS en
// js/usuarios/permisos-config.js — si agregas un módulo o una
// acción nueva, actualiza los dos lados.
const PERMISOS_MODULOS = {
  personal: ['ver', 'crear', 'editar', 'eliminar', 'exportar'],
  horarios: ['ver', 'crear', 'editar', 'eliminar', 'exportar'],
  sobretiempo: ['ver', 'crear', 'editar', 'eliminar', 'exportar'],
  vacaciones: ['ver', 'crear', 'editar', 'exportar'],
  permisos: ['ver', 'crear', 'editar', 'eliminar'],
  licencias: ['ver', 'crear', 'eliminar'],
  descansoMedico: ['ver', 'crear', 'eliminar'],
  auditoria: ['ver'],
  portalPersonal: ['ver', 'editar']
};

// Mapa acción del backend (handleRequest) -> {modulo, accion} que
// exige. Las acciones que NO aparecen aquí (login, logout,
// cambiarPassword, listUsuarios/crearUsuario/actualizarUsuario —
// estas ya se protegen aparte con requerirAdmin_ — y las del Portal
// de Autoactualización, que usan su propia sesión) no pasan por esta
// comprobación de permisos granulares.
const ACCIONES_MODULO = {
  list: { modulo: 'personal', accion: 'ver' },
  create: { modulo: 'personal', accion: 'crear' },
  update: { modulo: 'personal', accion: 'editar' },
  delete: { modulo: 'personal', accion: 'eliminar' },
  listEstadosPersonal: { modulo: 'personal', accion: 'ver' },
  listContratos: { modulo: 'personal', accion: 'ver' },
  createContrato: { modulo: 'personal', accion: 'editar' },
  updateContrato: { modulo: 'personal', accion: 'editar' },
  deleteContrato: { modulo: 'personal', accion: 'eliminar' },
  corregirVinculacion: { modulo: 'personal', accion: 'editar' },
  reordenarContratos: { modulo: 'personal', accion: 'editar' },

  listHorarios: { modulo: 'horarios', accion: 'ver' },
  getHorarioGrupo: { modulo: 'horarios', accion: 'ver' },
  createHorario: { modulo: 'horarios', accion: 'crear' },
  updateHorario: { modulo: 'horarios', accion: 'editar' },
  deleteHorario: { modulo: 'horarios', accion: 'eliminar' },
  generarSolicitudHorario: { modulo: 'horarios', accion: 'exportar' },

  listSobretiempo: { modulo: 'sobretiempo', accion: 'ver' },
  getSobretiempo: { modulo: 'sobretiempo', accion: 'ver' },
  obtenerBancoHoras: { modulo: 'sobretiempo', accion: 'ver' },
  listarSolicitudesDescansoBanco: { modulo: 'sobretiempo', accion: 'ver' },
  createSobretiempo: { modulo: 'sobretiempo', accion: 'crear' },
  crearSolicitudDescansoBanco: { modulo: 'sobretiempo', accion: 'crear' },
  updateSobretiempo: { modulo: 'sobretiempo', accion: 'editar' },
  registrarDescansoSobretiempo: { modulo: 'sobretiempo', accion: 'editar' },
  completarDescansoBanco: { modulo: 'sobretiempo', accion: 'editar' },
  cambiarAutorizacionSobretiempo: { modulo: 'sobretiempo', accion: 'editar' },
  registrarVerificacionSobretiempo: { modulo: 'sobretiempo', accion: 'editar' },
  anularSolicitudSobretiempo: { modulo: 'sobretiempo', accion: 'eliminar' },
  registrarPasoSobretiempo: { modulo: 'sobretiempo', accion: 'editar' },
  deleteSobretiempo: { modulo: 'sobretiempo', accion: 'eliminar' },
  eliminarDescansoSobretiempo: { modulo: 'sobretiempo', accion: 'eliminar' },
  generarSobretiempoXLSX: { modulo: 'sobretiempo', accion: 'exportar' },
  datosFormatoSobretiempo: { modulo: 'sobretiempo', accion: 'exportar' },
  updateSolicitudDescansoBanco: { modulo: 'sobretiempo', accion: 'editar' },
  deleteSolicitudDescansoBanco: { modulo: 'sobretiempo', accion: 'eliminar' },

  // v84: base de correos (listCorreos y registrarCorreosUso no se mapean: cualquier sesión válida,
  // porque se usan desde todos los módulos al enviar un correo).
  importarCorreos: { modulo: 'horarios', accion: 'editar' },
  saveCorreo: { modulo: 'horarios', accion: 'editar' },
  deleteCorreo: { modulo: 'horarios', accion: 'editar' },

  listVacaciones: { modulo: 'vacaciones', accion: 'ver' },
  getVacacion: { modulo: 'vacaciones', accion: 'ver' },
  createVacacion: { modulo: 'vacaciones', accion: 'crear' },
  updateVacacion: { modulo: 'vacaciones', accion: 'editar' },
  registrarGoceVacacion: { modulo: 'vacaciones', accion: 'editar' },
  eliminarGoceVacacion: { modulo: 'vacaciones', accion: 'editar' },
  deleteVacacion: { modulo: 'vacaciones', accion: 'eliminar' },

  listPermisos: { modulo: 'permisos', accion: 'ver' },
  getPermiso: { modulo: 'permisos', accion: 'ver' },
  createPermiso: { modulo: 'permisos', accion: 'crear' },
  updatePermiso: { modulo: 'permisos', accion: 'editar' },
  deletePermiso: { modulo: 'permisos', accion: 'eliminar' },

  listLicencias: { modulo: 'licencias', accion: 'ver' },
  getLicencia: { modulo: 'licencias', accion: 'ver' },
  createLicencia: { modulo: 'licencias', accion: 'crear' },
  updateLicencia: { modulo: 'licencias', accion: 'crear' },
  deleteLicencia: { modulo: 'licencias', accion: 'eliminar' },

  listDescansosMedicos: { modulo: 'descansoMedico', accion: 'ver' },
  getDescansoMedico: { modulo: 'descansoMedico', accion: 'ver' },
  createDescansoMedico: { modulo: 'descansoMedico', accion: 'crear' },
  updateDescansoMedico: { modulo: 'descansoMedico', accion: 'crear' },
  deleteDescansoMedico: { modulo: 'descansoMedico', accion: 'eliminar' },
  sendDescansoMedicoCorreo: { modulo: 'descansoMedico', accion: 'crear' },

  listAuditoria: { modulo: 'auditoria', accion: 'ver' },

  getConfigCamposPortal: { modulo: 'portalPersonal', accion: 'ver' },
  setConfigCamposPortal: { modulo: 'portalPersonal', accion: 'editar' }
};

// Objeto de permisos "todo en false", con la forma exacta de
// PERMISOS_MODULOS. Se usa como base al crear un usuario o al leer
// uno guardado con una versión anterior del catálogo (evita que
// falte una clave y rompa tienePermisoAccion_).
function permisosVacios_() {
  const permisos = {};
  Object.keys(PERMISOS_MODULOS).forEach(function(modulo) {
    permisos[modulo] = {};
    PERMISOS_MODULOS[modulo].forEach(function(accion) { permisos[modulo][accion] = false; });
  });
  return permisos;
}

// Sanea lo que llegue del frontend (params.permisos, una cadena
// JSON): solo conserva módulos/acciones que existan en
// PERMISOS_MODULOS y fuerza cada valor a booleano — así una cuenta
// nunca puede terminar con un permiso inventado o mal escrito.
function normalizarPermisos_(permisosCrudos) {
  const base = permisosVacios_();
  let entrada = permisosCrudos;
  if (typeof entrada === 'string') {
    try { entrada = JSON.parse(entrada); } catch (e) { entrada = null; }
  }
  if (!entrada || typeof entrada !== 'object') return base;

  Object.keys(base).forEach(function(modulo) {
    if (entrada[modulo] && typeof entrada[modulo] === 'object') {
      Object.keys(base[modulo]).forEach(function(accion) {
        base[modulo][accion] = entrada[modulo][accion] === true;
      });
    }
  });
  return base;
}

function parsearPermisosGuardados_(valorCelda) {
  if (!valorCelda) return permisosVacios_();
  try {
    return normalizarPermisos_(JSON.parse(valorCelda));
  } catch (e) {
    return permisosVacios_();
  }
}

// Puerta central de permisos, llamada desde handleRequest para TODA
// acción que aparezca en ACCIONES_MODULO. Un "admin" siempre pasa.
// Una acción que no esté mapeada (login, gestión de usuarios, portal
// del personal, etc.) tampoco se bloquea aquí: cada una ya se protege
// por su cuenta (requerirAdmin_, sesión propia del portal, ...).
function tienePermisoAccion_(sesion, action) {
  if (!sesion) return false;
  if (sesion.rol === 'admin') return true;

  const requerido = ACCIONES_MODULO[action];
  if (!requerido) return true; // acción no gobernada por este sistema de permisos

  const permisos = sesion.permisos || {};
  const permisosModulo = permisos[requerido.modulo];
  return !!(permisosModulo && permisosModulo[requerido.accion] === true);
}

// Acciones que no requieren sesión ADMINISTRATIVA iniciada. Además de
// "login" (acceso admin), aquí van las acciones del PORTAL DE
// AUTOACTUALIZACIÓN DEL PERSONAL (ver Codigo_PortalPersonal.gs): ese
// portal usa su propio sistema de sesión (obtenerSesionEmpleado_),
// completamente separado del de BD_USUARIOS, así que cada una de esas
// funciones valida su propio token internamente en vez de depender de
// la sesión admin de más abajo.
const PUBLIC_ACTIONS = ['login', 'loginPersonal', 'logoutPersonal', 'misDatos', 'actualizarMisDatos',
  'crearPropuesta', 'misPropuestas', 'cancelarPropuesta', 'editarPropuesta', 'eliminarPropuesta', 'miSaldoPortal'];

function sha256Hex(texto) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8);
  return bytes.map(b => {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function hashPassword(password, salt) {
  return sha256Hex(salt + '::' + password);
}

// Crea BD_USUARIOS con sus encabezados y un usuario "admin" de
// ejemplo (contraseña "admin123") si la hoja aún no existe. Igual
// que BD_HORARIOS, se autogenera para no depender de un paso manual.
function getUsersSheet() {
  const ss = getSpreadsheet();
  let sheet = ss.getSheetByName(USERS_SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(USERS_SHEET_NAME);
    sheet.appendRow(USERS_HEADERS);
    sheet.getRange(1, 1, 1, USERS_HEADERS.length).setFontWeight('bold');

    const saltInicial = Utilities.getUuid();
    sheet.appendRow([
      'admin',
      saltInicial,
      hashPassword('admin123', saltInicial),
      'Administrador',
      'admin',
      true,
      new Date(),
      '',
      '{}' // un admin tiene acceso total; no usa la matriz de permisos
    ]);
  }

  return sheet;
}

function buscarUsuario(usuario) {
  const sheet = getUsersSheet();
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).toLowerCase() === String(usuario).toLowerCase()) {
      return { rowIndex: i + 1, data: data[i] };
    }
  }
  return null;
}

function getAuditSheet() {
  const ss = getSpreadsheet();
  let sheet = ss.getSheetByName(AUDIT_SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(AUDIT_SHEET_NAME);
    sheet.appendRow(AUDIT_HEADERS);
    sheet.getRange(1, 1, 1, AUDIT_HEADERS.length).setFontWeight('bold');
  }

  return sheet;
}

// Registra una fila en BD_AUDITORIA. Se llama SIEMPRE del lado
// servidor (nunca confía en el frontend), justo después de que una
// operación de escritura (o un login/logout) se completó con éxito,
// para que exista un historial de "quién hizo qué y cuándo" visible
// para la interfaz (antes esto solo se podía ver revisando a mano
// los cambios en la hoja de datos, sin ningún registro dedicado).
function registrarAuditoria(usuario, accion, modulo, detalle, idAfectado) {
  try {
    const sheet = getAuditSheet();
    sheet.appendRow([new Date(), usuario || 'desconocido', accion, modulo, detalle || '', idAfectado || '']);
  } catch (error) {
    // La auditoría nunca debe tumbar la operación principal.
    Logger.log('No se pudo registrar auditoría: ' + error);
  }
}

function crearTokenSesion(usuarioObj) {
  const token = Utilities.getUuid();
  const payload = JSON.stringify({
    usuario: usuarioObj.usuario,
    nombre: usuarioObj.nombre,
    rol: usuarioObj.rol,
    // Se guarda ya normalizado dentro del propio token de sesión (en
    // CacheService) para que tienePermisoAccion_ pueda comprobarlo en
    // cada petición sin volver a leer BD_USUARIOS.
    permisos: usuarioObj.permisos || permisosVacios_()
  });
  CacheService.getScriptCache().put(SESSION_CACHE_PREFIX + token, payload, SESSION_DURATION_SEC);
  return token;
}

function obtenerSesion(token) {
  if (!token) return null;
  const raw = CacheService.getScriptCache().get(SESSION_CACHE_PREFIX + token);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function eliminarSesion(token) {
  if (!token) return;
  CacheService.getScriptCache().remove(SESSION_CACHE_PREFIX + token);
}

// ============================================================
// LOGIN / LOGOUT / CAMBIO DE CONTRASEÑA
// ============================================================

function login(params) {
  try {
    const usuario = String(params.usuario || '').trim();
    const password = String(params.password || '');

    if (!usuario || !password) {
      return createJsonResponse(false, 'Usuario y contraseña son requeridos');
    }

    const encontrado = buscarUsuario(usuario);
    if (!encontrado) {
      registrarAuditoria(usuario, 'LOGIN_FALLIDO', 'Sistema', 'Usuario no encontrado');
      return createJsonResponse(false, 'Usuario o contraseña incorrectos');
    }

    const [usuarioGuardado, salt, hashGuardado, nombre, rol, activo, , , permisosGuardados] = encontrado.data;

    if (activo === false || String(activo).toUpperCase() === 'NO' || String(activo).toUpperCase() === 'FALSE') {
      registrarAuditoria(usuario, 'LOGIN_FALLIDO', 'Sistema', 'Usuario inactivo');
      return createJsonResponse(false, 'Este usuario está inactivo. Contacta al administrador');
    }

    if (hashPassword(password, salt) !== hashGuardado) {
      registrarAuditoria(usuario, 'LOGIN_FALLIDO', 'Sistema', 'Contraseña incorrecta');
      return createJsonResponse(false, 'Usuario o contraseña incorrectos');
    }

    const usuarioObj = {
      usuario: usuarioGuardado,
      nombre: nombre || usuarioGuardado,
      rol: rol || 'usuario',
      permisos: parsearPermisosGuardados_(permisosGuardados)
    };
    const token = crearTokenSesion(usuarioObj);

    const sheet = getUsersSheet();
    sheet.getRange(encontrado.rowIndex, USERS_HEADERS.indexOf('ULTIMO_ACCESO') + 1).setValue(new Date());

    registrarAuditoria(usuarioObj.usuario, 'LOGIN', 'Sistema', 'Inicio de sesión correcto');

    return createJsonResponse(true, 'Sesión iniciada correctamente', {
      token,
      usuario: usuarioObj.usuario,
      nombre: usuarioObj.nombre,
      rol: usuarioObj.rol,
      permisos: usuarioObj.permisos,
      expiraEnSegundos: SESSION_DURATION_SEC
    });

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

function logout(params) {
  const sesion = obtenerSesion(params.token);
  eliminarSesion(params.token);
  if (sesion) {
    registrarAuditoria(sesion.usuario, 'LOGOUT', 'Sistema', 'Cierre de sesión');
  }
  return createJsonResponse(true, 'Sesión cerrada');
}

function cambiarPassword(params) {
  try {
    const sesion = obtenerSesion(params.token);
    if (!sesion) return createJsonResponse(false, 'Sesión inválida o expirada');

    const passwordActual = String(params.passwordActual || '');
    const passwordNueva = String(params.passwordNueva || '');

    if (!passwordActual || !passwordNueva) {
      return createJsonResponse(false, 'Debes indicar la contraseña actual y la nueva');
    }
    if (passwordNueva.length < 6) {
      return createJsonResponse(false, 'La nueva contraseña debe tener al menos 6 caracteres');
    }

    const encontrado = buscarUsuario(sesion.usuario);
    if (!encontrado) return createJsonResponse(false, 'Usuario no encontrado');

    const [, salt, hashGuardado] = encontrado.data;
    if (hashPassword(passwordActual, salt) !== hashGuardado) {
      return createJsonResponse(false, 'La contraseña actual es incorrecta');
    }

    const nuevoSalt = Utilities.getUuid();
    const sheet = getUsersSheet();
    sheet.getRange(encontrado.rowIndex, USERS_HEADERS.indexOf('SALT') + 1).setValue(nuevoSalt);
    sheet.getRange(encontrado.rowIndex, USERS_HEADERS.indexOf('PASSWORD_HASH') + 1).setValue(hashPassword(passwordNueva, nuevoSalt));

    registrarAuditoria(sesion.usuario, 'CAMBIO_PASSWORD', 'Sistema', 'Cambio de contraseña propio');

    return createJsonResponse(true, 'Contraseña actualizada correctamente');

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// ============================================================
// GESTIÓN DE USUARIOS (solo administradores)
// ============================================================
// Pantalla "Usuarios" del sidebar (visible solo para ROL = "admin"
// en el frontend): permite crear cuentas nuevas de BD_USUARIOS,
// editar nombre/rol, activar/desactivar el acceso y restablecer la
// contraseña de otra cuenta. handleRequest ya exige sesión válida
// para estas tres acciones (no están en PUBLIC_ACTIONS) y API_KEY
// para crearUsuario/actualizarUsuario (están en WRITE_ACTIONS);
// requerirAdmin_ agrega la comprobación de que, además, esa sesión
// pertenezca a un usuario con ROL = "admin" — sin esto, cualquier
// cuenta normal podría gestionar el resto de usuarios.
// ============================================================

function requerirAdmin_(params) {
  const sesion = obtenerSesion(params.token);
  if (!sesion) return { error: createJsonResponse(false, 'Sesión inválida o expirada. Vuelve a iniciar sesión.') };
  if (sesion.rol !== 'admin') {
    return { error: createJsonResponse(false, 'Solo un administrador puede gestionar usuarios') };
  }
  return { sesion: sesion };
}

function esActivo_(valor) {
  return valor === true || String(valor).toUpperCase() === 'TRUE';
}

// Cuenta cuántos administradores activos quedarían si se excluye al
// usuario indicado — se usa para bloquear el cambio que dejaría al
// sistema sin ningún admin capaz de volver a entrar.
function contarAdminsActivos_(excluirUsuario) {
  const sheet = getUsersSheet();
  const data = sheet.getDataRange().getValues();
  let n = 0;
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const usuario = String(row[USERS_HEADERS.indexOf('USUARIO')]);
    const rol = row[USERS_HEADERS.indexOf('ROL')];
    if (rol === 'admin' && esActivo_(row[USERS_HEADERS.indexOf('ACTIVO')]) &&
        usuario.toLowerCase() !== String(excluirUsuario || '').toLowerCase()) {
      n++;
    }
  }
  return n;
}

// Lista las cuentas de BD_USUARIOS (sin SALT ni PASSWORD_HASH: esos
// dos campos nunca salen del backend).
function listUsuarios(params) {
  try {
    const chk = requerirAdmin_(params);
    if (chk.error) return chk.error;

    const sheet = getUsersSheet();
    const data = sheet.getDataRange().getValues();
    const iUsuario = USERS_HEADERS.indexOf('USUARIO');
    const iNombre = USERS_HEADERS.indexOf('NOMBRE');
    const iRol = USERS_HEADERS.indexOf('ROL');
    const iActivo = USERS_HEADERS.indexOf('ACTIVO');
    const iCreacion = USERS_HEADERS.indexOf('FECHA_CREACION');
    const iAcceso = USERS_HEADERS.indexOf('ULTIMO_ACCESO');
    const iPermisos = USERS_HEADERS.indexOf('PERMISOS');

    const lista = [];
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      lista.push({
        usuario: String(row[iUsuario]),
        nombre: String(row[iNombre] || ''),
        rol: row[iRol] || 'usuario',
        activo: esActivo_(row[iActivo]),
        fechaCreacion: row[iCreacion] instanceof Date ? row[iCreacion].toISOString() : String(row[iCreacion] || ''),
        ultimoAcceso: row[iAcceso] instanceof Date ? row[iAcceso].toISOString() : String(row[iAcceso] || ''),
        permisos: parsearPermisosGuardados_(row[iPermisos])
      });
    }

    return createJsonResponse(true, 'OK', lista);

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

function crearUsuario(params) {
  try {
    const chk = requerirAdmin_(params);
    if (chk.error) return chk.error;

    const usuario = String(params.usuario || '').trim();
    const password = String(params.password || '');
    const nombre = String(params.nombre || '').trim();
    const rol = (params.rol === 'admin') ? 'admin' : 'usuario';
    const activo = params.activo === undefined ? true : esActivo_(params.activo);
    // Un admin no usa permisos granulares (acceso total siempre); para
    // un usuario normal se sanea lo que mande el frontend contra el
    // catálogo de PERMISOS_MODULOS.
    const permisos = (rol === 'admin') ? permisosVacios_() : normalizarPermisos_(params.permisos);

    if (!usuario || !nombre || !password) {
      return createJsonResponse(false, 'Usuario, nombre y contraseña son requeridos');
    }
    if (password.length < 6) {
      return createJsonResponse(false, 'La contraseña debe tener al menos 6 caracteres');
    }
    if (buscarUsuario(usuario)) {
      return createJsonResponse(false, 'Ya existe un usuario con ese nombre de acceso');
    }

    const salt = Utilities.getUuid();
    const sheet = getUsersSheet();
    sheet.appendRow([usuario, salt, hashPassword(password, salt), nombre, rol, activo, new Date(), '', JSON.stringify(permisos)]);

    registrarAuditoria(chk.sesion.usuario, 'CREAR_USUARIO', 'Usuarios',
      'Creó el usuario "' + usuario + '" (' + nombre + ') con rol ' + rol, usuario);

    return createJsonResponse(true, 'Usuario creado correctamente', { usuario: usuario, nombre: nombre, rol: rol, activo: activo, permisos: permisos });

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

function actualizarUsuario(params) {
  try {
    const chk = requerirAdmin_(params);
    if (chk.error) return chk.error;

    const usuario = String(params.usuario || '').trim();
    if (!usuario) return createJsonResponse(false, 'Falta indicar el usuario a modificar');

    const encontrado = buscarUsuario(usuario);
    if (!encontrado) return createJsonResponse(false, 'Usuario no encontrado');

    const iNombre = USERS_HEADERS.indexOf('NOMBRE');
    const iRol = USERS_HEADERS.indexOf('ROL');
    const iActivo = USERS_HEADERS.indexOf('ACTIVO');
    const iSalt = USERS_HEADERS.indexOf('SALT');
    const iHash = USERS_HEADERS.indexOf('PASSWORD_HASH');
    const iPermisos = USERS_HEADERS.indexOf('PERMISOS');

    const rolActual = encontrado.data[iRol];
    const eraAdminActivo = rolActual === 'admin' && esActivo_(encontrado.data[iActivo]);

    const nombreNuevo = params.nombre !== undefined ? String(params.nombre).trim() : null;
    const rolNuevo = params.rol !== undefined ? (params.rol === 'admin' ? 'admin' : 'usuario') : null;
    const activoNuevo = params.activo !== undefined ? esActivo_(params.activo) : null;
    const passwordNueva = params.passwordNueva !== undefined && params.passwordNueva !== '' ? String(params.passwordNueva) : null;
    // El rol resultante (nuevo si vino en la petición, si no el actual)
    // decide si los permisos que se guardan son la matriz saneada o un
    // objeto vacío (un admin nunca queda con permisos "pegados" de
    // cuando era usuario normal).
    const rolResultante = rolNuevo !== null ? rolNuevo : rolActual;
    let permisosNuevos = null;
    if (rolResultante === 'admin' && rolNuevo !== null) {
      // Pasó a (o se confirma como) admin: nunca debe quedar con
      // permisos de una etapa anterior como usuario normal.
      permisosNuevos = permisosVacios_();
    } else if (params.permisos !== undefined) {
      permisosNuevos = (rolResultante === 'admin') ? permisosVacios_() : normalizarPermisos_(params.permisos);
    }

    if (nombreNuevo !== null && !nombreNuevo) {
      return createJsonResponse(false, 'El nombre no puede quedar vacío');
    }
    if (passwordNueva !== null && passwordNueva.length < 6) {
      return createJsonResponse(false, 'La nueva contraseña debe tener al menos 6 caracteres');
    }

    // Salvaguarda: no dejar al sistema sin ningún administrador
    // activo (ni quitándole el rol, ni desactivando la cuenta).
    const dejariaDeSerAdminActivo = eraAdminActivo &&
      ((rolNuevo !== null && rolNuevo !== 'admin') || activoNuevo === false);
    if (dejariaDeSerAdminActivo && contarAdminsActivos_(usuario) === 0) {
      return createJsonResponse(false, 'No puedes hacer ese cambio: "' + usuario + '" es el único administrador activo del sistema');
    }

    const sheet = getUsersSheet();
    if (nombreNuevo !== null) sheet.getRange(encontrado.rowIndex, iNombre + 1).setValue(nombreNuevo);
    if (rolNuevo !== null) sheet.getRange(encontrado.rowIndex, iRol + 1).setValue(rolNuevo);
    if (activoNuevo !== null) sheet.getRange(encontrado.rowIndex, iActivo + 1).setValue(activoNuevo);
    if (permisosNuevos !== null) sheet.getRange(encontrado.rowIndex, iPermisos + 1).setValue(JSON.stringify(permisosNuevos));
    if (passwordNueva !== null) {
      const nuevoSalt = Utilities.getUuid();
      sheet.getRange(encontrado.rowIndex, iSalt + 1).setValue(nuevoSalt);
      sheet.getRange(encontrado.rowIndex, iHash + 1).setValue(hashPassword(passwordNueva, nuevoSalt));
    }

    registrarAuditoria(chk.sesion.usuario, 'ACTUALIZAR_USUARIO', 'Usuarios',
      'Actualizó el usuario "' + usuario + '"'
      + (passwordNueva !== null ? ' (incluye restablecer contraseña)' : '')
      + (permisosNuevos !== null ? ' (permisos de acceso actualizados)' : ''), usuario);

    return createJsonResponse(true, 'Usuario actualizado correctamente');

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// Elimina DEFINITIVAMENTE una cuenta de BD_USUARIOS (borra la fila).
// Reglas, comprobadas aquí en el servidor sin confiar en el frontend:
//  - solo un admin con sesión válida (requerirAdmin_) y API key;
//  - no puede eliminarse a sí mismo;
//  - la cuenta debe estar INACTIVA (primero se desactiva y luego se
//    elimina), lo que además garantiza que nunca se borre a un
//    administrador activo ni se deje al sistema sin admins;
//  - el frontend manda confirmarUsuario = nombre de acceso exacto,
//    como confirmación de que se eligió la cuenta correcta.
// El historial de BD_AUDITORIA se conserva (queda la entrada
// ELIMINAR_USUARIO con quién la borró y los datos de la cuenta).
function eliminarUsuario(params) {
  const lock = LockService.getScriptLock();
  try {
    const chk = requerirAdmin_(params);
    if (chk.error) return chk.error;

    const usuario = String(params.usuario || '').trim();
    if (!usuario) return createJsonResponse(false, 'Falta indicar el usuario a eliminar');

    if (usuario.toLowerCase() === String(chk.sesion.usuario || '').toLowerCase()) {
      return createJsonResponse(false, 'No puedes eliminar tu propia cuenta');
    }
    if (String(params.confirmarUsuario || '').trim().toLowerCase() !== usuario.toLowerCase()) {
      return createJsonResponse(false, 'La confirmación no coincide con el nombre de usuario');
    }

    lock.waitLock(10000);

    // Se busca DENTRO del lock: deleteRow desplaza las filas, así que
    // el rowIndex tiene que ser el vigente en este instante.
    const encontrado = buscarUsuario(usuario);
    if (!encontrado) return createJsonResponse(false, 'Usuario no encontrado');

    const iNombre = USERS_HEADERS.indexOf('NOMBRE');
    const iRol = USERS_HEADERS.indexOf('ROL');
    const iActivo = USERS_HEADERS.indexOf('ACTIVO');

    if (esActivo_(encontrado.data[iActivo])) {
      return createJsonResponse(false, 'Primero desactiva la cuenta \"' + usuario + '\" para poder eliminarla definitivamente');
    }
    // Salvaguarda extra (no debería ocurrir porque ya está inactiva):
    // nunca dejar el sistema sin ningún administrador activo.
    if (encontrado.data[iRol] === 'admin' && contarAdminsActivos_(usuario) === 0) {
      return createJsonResponse(false, 'No puedes eliminar la única cuenta de administrador del sistema');
    }

    const nombre = String(encontrado.data[iNombre] || '');
    const rol = encontrado.data[iRol] || 'usuario';

    getUsersSheet().deleteRow(encontrado.rowIndex);

    registrarAuditoria(chk.sesion.usuario, 'ELIMINAR_USUARIO', 'Usuarios',
      'Eliminó definitivamente el usuario \"' + usuario + '\" (' + nombre + ', rol ' + rol + ')', usuario);

    return createJsonResponse(true, 'Usuario eliminado definitivamente');

  } catch (error) {
    return createJsonResponse(false, error.toString());
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

// Lista el historial de actividad (BD_AUDITORIA), más reciente
// primero. Admite filtros opcionales: modulo, usuario, q (busca en
// DETALLE/ID_AFECTADO) y limit (por defecto 300, tope 1000). Esta es
// la función que alimenta el panel "Actividad" de la interfaz, para
// que create/update/delete de Personal y Horarios dejen de ser
// visibles SOLO en la hoja de cálculo.
function listarAuditoria(params) {
  try {
    const sheet = getAuditSheet();
    const data = sheet.getDataRange().getValues();

    if (data.length < 2) {
      return createJsonResponse(true, 'Sin actividad registrada', []);
    }

    const filtroModulo = (params.modulo || '').toLowerCase();
    const filtroUsuario = (params.usuario || '').toLowerCase();
    const filtroQ = (params.q || '').toLowerCase();
    const limit = Math.min(parseInt(params.limit, 10) || 300, 1000);

    const registros = [];
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const fecha = row[0] instanceof Date ? row[0].toISOString() : String(row[0] || '');
      const usuario = String(row[1] || '');
      const accion = String(row[2] || '');
      const modulo = String(row[3] || '');
      const detalle = String(row[4] || '');
      const idAfectado = String(row[5] || '');

      if (filtroModulo && modulo.toLowerCase() !== filtroModulo) continue;
      if (filtroUsuario && usuario.toLowerCase() !== filtroUsuario) continue;
      if (filtroQ && !(detalle.toLowerCase().includes(filtroQ) || idAfectado.toLowerCase().includes(filtroQ) || usuario.toLowerCase().includes(filtroQ))) continue;

      registros.push({ FECHA: fecha, USUARIO: usuario, ACCION: accion, MODULO: modulo, DETALLE: detalle, ID_AFECTADO: idAfectado });
    }

    registros.reverse(); // más reciente primero
    return createJsonResponse(true, 'Actividad obtenida exitosamente', registros.slice(0, limit));

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// ============================================================
// MANEJADOR GET / POST
// ============================================================
// NOTA: El frontend (js/api.js) hace fetch(url) sin especificar
// method, lo que en el navegador siempre es GET. Por eso ambos
// manejadores delegan a la misma función handleRequest, evitando
// duplicar el switch de acciones (antes doGet y doPost repetían
// exactamente la misma lógica).
// ============================================================
function doGet(e) {
  return handleRequest(e);
}

function doPost(e) {
  return handleRequest(e);
}

function handleRequest(e) {
  if (!e) e = { parameter: { action: 'list' } };
  const params = e.parameter || {};
  // Cuerpo JSON (POST text/plain): se usa para datos grandes como el correo con
  // adjuntos, que no caben en la URL. Solo completa claves que no vengan ya en la
  // URL (action, key y token siempre salen de la URL) y nunca las que empiezan con "__".
  if (e.postData && e.postData.contents && String(e.postData.contents).charAt(0) === '{') {
    try {
      const cuerpo = JSON.parse(e.postData.contents);
      Object.keys(cuerpo).forEach(k => { if (k.indexOf('__') !== 0 && params[k] === undefined) params[k] = cuerpo[k]; });
    } catch (err) {}
  }
  const action = params.action || 'list';
  let sesion = null; // se rellena abajo si la acción exige sesión; getEmployees() la usa para filtrar inactivos

  // Acceso: TODA acción salvo "login" exige una sesión válida (ver
  // SEGURIDAD - LOGIN / SESIONES arriba). Esto es lo que impide que
  // se pueda leer o escribir CUALQUIER dato sin haber iniciado
  // sesión antes desde la pantalla de acceso de la SPA.
  if (PUBLIC_ACTIONS.indexOf(action) === -1) {
    sesion = obtenerSesion(params.token);
    if (!sesion) {
      return createJsonResponse(false, 'Sesión inválida o expirada. Vuelve a iniciar sesión.');
    }
    // Se adjunta a params para que las funciones de escritura puedan
    // dejar constancia de QUIÉN hizo el cambio en BD_AUDITORIA.
    params.__usuario = sesion.usuario;

    // Permisos de acceso granulares (checkboxes por módulo/acción,
    // ver PERMISOS_MODULOS / ACCESOS_MODULO arriba): esta es la
    // comprobación REAL, del lado servidor — ocultar un botón en el
    // sidebar (ver app.js) es solo comodidad visual. Un admin siempre
    // pasa; una cuenta normal necesita el permiso exacto que exige
    // esta acción.
    if (!tienePermisoAccion_(sesion, action)) {
      return createJsonResponse(false, 'No tienes permiso para realizar esta acción. Contacta a un administrador.');
    }
  }

  // Protección adicional: las acciones de escritura además requieren
  // la API key (defensa en profundidad junto con la sesión).
  if (WRITE_ACTIONS.indexOf(action) !== -1) {
    if (!params.key || params.key !== API_KEY) {
      return createJsonResponse(false, 'No autorizado: clave de API inválida o faltante');
    }
  }

  switch (action) {
    case 'login':
      return login(params);
    case 'logout':
      return logout(params);
    case 'cambiarPassword':
      return cambiarPassword(params);
    // ---- Gestión de Usuarios (solo administradores) ----
    case 'listUsuarios':
      return listUsuarios(params);
    case 'crearUsuario':
      return crearUsuario(params);
    case 'actualizarUsuario':
      return actualizarUsuario(params);
    case 'eliminarUsuario':
      return eliminarUsuario(params);
    case 'listAuditoria':
      return listarAuditoria(params);
    case 'list':
      return getEmployees(sesion);
    case 'create':
      return createEmployee(params);
    case 'update':
      return updateEmployee(params);
    case 'listUbicaciones':
      return listUbicaciones(params);
    case 'listContratos':
      return listContratos(params);
    case 'createContrato':
      return createContrato(params);
    case 'updateContrato':
      return updateContrato(params);
    case 'deleteContrato':
      return deleteContrato(params);
    case 'corregirVinculacion':
      return corregirVinculacion(params);
    case 'migrarContratos':
      return migrarContratos(params);
    case 'reordenarContratos':
      return reordenarContratos(params);
    case 'delete':
      return deleteEmployee(params);
    case 'createHorario':
      return createHorario(params);
    case 'updateHorario':
      return updateHorario(params);
    case 'deleteHorario':
      return deleteHorario(params);
    case 'listHorarios':
      return getHorariosAgrupados(params);
    case 'getHorarioGrupo':
      return getHorarioGrupo(params);
    case 'generarSolicitudHorario': 
      return generarSolicitudHorario(params);
    case 'eliminarDescansoSobretiempo':
      return eliminarDescansoSobretiempo(params);
    // ---- Módulo Sobretiempo (ver Codigo_Sobretiempo.gs) ----
    case 'createSobretiempo':
      return createSobretiempo(params);
    case 'updateSobretiempo':
      return updateSobretiempo(params);
    case 'registrarDescansoSobretiempo':
      return registrarDescansoSobretiempo(params);
    case 'deleteSobretiempo':
      return deleteSobretiempo(params);
    case 'listSobretiempo':
      return listSobretiempo(params);
    case 'getSobretiempo':
      return getSobretiempo(params);
    case 'generarSobretiempoXLSX':
      return generarSobretiempoXLSX(params);
    case 'datosFormatoSobretiempo':
      return datosFormatoSobretiempo(params);
    case 'obtenerBancoHoras':
      return obtenerBancoHoras(params);
    case 'crearSolicitudDescansoBanco':
      return crearSolicitudDescansoBanco(params);
    case 'listarSolicitudesDescansoBanco':
      return listarSolicitudesDescansoBanco(params);
    case 'completarDescansoBanco':
      return completarDescansoBanco(params);
    case 'cambiarAutorizacionSobretiempo':
      return cambiarAutorizacionSobretiempo(params);
    case 'registrarVerificacionSobretiempo':
      return registrarVerificacionSobretiempo(params);
    case 'anularSolicitudSobretiempo':
      return anularSolicitudSobretiempo(params);
    case 'registrarPasoSobretiempo':
      return registrarPasoSobretiempo(params);
     case 'createPermiso':
     return createPermiso(params);
   case 'updatePermiso':
     return updatePermiso(params);
   case 'deletePermiso':
     return deletePermiso(params);
    case 'listPermisos':
     return listPermisos(params);
   case 'getPermiso':
      return getPermiso(params);
    // ---- Módulo Vacaciones (ver Codigo_Vacaciones.gs) ----
    // Mismo patrón de dos fases que Sobretiempo: Fase 1 registra el
    // saldo del período (createVacacion/updateVacacion/deleteVacacion,
    // listVacaciones/getVacacion para leer) y Fase 2 agrega/quita
    // tramos de goce que descuentan ese saldo (registrarGoceVacacion/
    // eliminarGoceVacacion). No hay generarVacacionXLSX: el reporte
    // se arma enteramente en el navegador a partir de listVacaciones
    // (ver js/vacaciones/vacaciones-export-xlsx.js).
    case 'createVacacion':
      return createVacacion(params);
    case 'updateVacacion':
      return updateVacacion(params);
    case 'deleteVacacion':
      return deleteVacacion(params);
    case 'listVacaciones':
      return listVacaciones(params);
    case 'getVacacion':
      return getVacacion(params);
    case 'registrarGoceVacacion':
      return registrarGoceVacacion(params);
    case 'eliminarGoceVacacion':
      return eliminarGoceVacacion(params);
    // ---- Módulo Licencias (ver Codigo_Licencias.gs) ----
    case 'updateLicencia':
      return updateLicencia(params);
    case 'updateDescansoMedico':
      return updateDescansoMedico(params);
    case 'updateSolicitudDescansoBanco':
      return updateSolicitudDescansoBanco(params);
    case 'deleteSolicitudDescansoBanco':
      return deleteSolicitudDescansoBanco(params);
    case 'listCorreos':
      return listCorreos(params);
    case 'registrarCorreosUso':
      return registrarCorreosUso(params);
    case 'importarCorreos':
      return importarCorreos(params);
    case 'saveCorreo':
      return saveCorreo(params);
    case 'deleteCorreo':
      return deleteCorreo(params);
    case 'createLicencia':
      return createLicencia(params);
    case 'listLicencias':
      return listLicencias(params);
    case 'getLicencia':
      return getLicencia(params);
    case 'deleteLicencia':
      return deleteLicencia(params);

    // ---- Módulo Descanso médico (ver Codigo_DescansoMedico.gs) ----
    case 'createDescansoMedico':
      return createDescansoMedico(params);
    case 'listDescansosMedicos':
      return listDescansosMedicos(params);
    case 'getDescansoMedico':
      return getDescansoMedico(params);
    case 'deleteDescansoMedico':
      return deleteDescansoMedico(params);
    case 'sendDescansoMedicoCorreo':
      return sendDescansoMedicoCorreo(params);

    // ---- PORTAL DE AUTOACTUALIZACIÓN DEL PERSONAL (ver Codigo_PortalPersonal.gs) ----
    // loginPersonal/logoutPersonal/misDatos/actualizarMisDatos usan su
    // propia sesión (obtenerSesionEmpleado_), separada de la sesión
    // admin — por eso están en PUBLIC_ACTIONS y cada función valida su
    // propio token por dentro.
    case 'loginPersonal':
      return loginPersonal(params);
    case 'logoutPersonal':
      return logoutPersonal(params);
    case 'misDatos':
      return misDatosPersonal(params);
    case 'actualizarMisDatos':
      return actualizarMisDatosPersonal(params);
    case 'listEstadosPersonal':
      return listEstadosPersonal(params);
    // ---- PROPUESTAS DEL PERSONAL (ver Codigo_Propuestas.gs) ----
    case 'crearPropuesta':
      return crearPropuesta(params);
    case 'misPropuestas':
      return misPropuestas(params);
    case 'miSaldoPortal':
      return miSaldoPortal(params);
    case 'cancelarPropuesta':
      return cancelarPropuesta(params);
    case 'editarPropuesta':
      return editarPropuesta(params);
    case 'eliminarPropuesta':
      return eliminarPropuesta(params);
    case 'listPropuestas':
      return listPropuestas(params);
    case 'resolverPropuesta':
      return resolverPropuesta(params);
    // Configuración (editable/visible por campo) del Portal de
    // Autoactualización — acciones ADMINISTRATIVAS: exigen sesión
    // admin normal (no están en PUBLIC_ACTIONS). La de guardar además
    // exige la API key por estar en WRITE_ACTIONS.
    case 'getConfigCamposPortal':
      return getConfigCamposPortal(params);
    case 'setConfigCamposPortal':
      return setConfigCamposPortal(params);

    default:
      return createJsonResponse(false, 'Acción no reconocida: "' + action + '". Acciones disponibles: login, logout, cambiarPassword, listUsuarios, crearUsuario, actualizarUsuario, eliminarUsuario, listAuditoria, list, create, update, delete, createHorario, updateHorario, deleteHorario, listHorarios, getHorarioGrupo, generarSolicitudHorario, createSobretiempo, updateSobretiempo, registrarDescansoSobretiempo, deleteSobretiempo, listSobretiempo, getSobretiempo, generarSobretiempoXLSX, datosFormatoSobretiempo, obtenerBancoHoras, crearSolicitudDescansoBanco, listarSolicitudesDescansoBanco, completarDescansoBanco, cambiarAutorizacionSobretiempo, registrarVerificacionSobretiempo, anularSolicitudSobretiempo, registrarPasoSobretiempo, createPermiso, updatePermiso, deletePermiso, listPermisos, getPermiso, createVacacion, updateVacacion, deleteVacacion, listVacaciones, getVacacion, registrarGoceVacacion, eliminarGoceVacacion, createLicencia, deleteLicencia, listLicencias, getLicencia, createDescansoMedico, deleteDescansoMedico, sendDescansoMedicoCorreo, listDescansosMedicos, getDescansoMedico, loginPersonal, logoutPersonal, misDatos, actualizarMisDatos, listEstadosPersonal, getConfigCamposPortal, setConfigCamposPortal');
  }
}

// ============================================================
// FUNCIONES AUXILIARES
// ============================================================

function createJsonResponse(success, message, data = null) {
  const response = { success, message };
  if (data !== null) {
    response.data = data;
  }
  return ContentService
    .createTextOutput(JSON.stringify(response))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSheet() {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);

  if (!sheet) {
    throw new Error(`Hoja "${SHEET_NAME}" no encontrada`);
  }

  return sheet;
}

// Columna O = HORAS_SEMANA (horas totales), columna P = OBSERVACION.
// OBSERVACION va AL FINAL a propósito para que un texto largo (o con
// coma/salto de línea) nunca quede "en medio" de las columnas de
// horas — así ninguna columna numérica/de hora se corre si alguien
// escribe una observación larga.
const HORARIOS_HEADERS = [
  'ID_GRUPO', 'FECHA_REGISTRO', 'FECHA_ACTUALIZACION', 'CODE', 'ID_PERSONAL', 'EMPLEADO',
  'FECHA_INICIO', 'FECHA_FIN', 'DIA', 'HORA_INGRESO', 'INICIO_REFRIGERIO', 'FIN_REFRIGERIO',
  'HORA_SALIDA', 'HORAS_DIA', 'HORAS_SEMANA', 'OBSERVACION',
  'TIPO_HORARIO', 'MOTIVOS',
  'SOLICITADO_POR', 'JEFE_DEPENDENCIA', 'FECHA_SOLICITUD', 'CONFORMIDAD_TRABAJADOR',
  'SUSTENTOS'
];
// SUSTENTOS: motivos marcados en la solicitud (textos separados por "|").
// TIPO_HORARIO: 'Temporal' | 'Permanente' | 'Rotativo' (vacío en horarios antiguos).
// MOTIVOS: códigos separados por coma: 'PERSONAL' (social: personal o familiar)
// y/o 'OPERATIVO' (necesidad operativa del área). Alimentan las X del formato
// de Solicitud de cambio de horario. SOLICITADO_POR: 'Trabajador' (motivo social) o 'Jefe'
// (motivo técnico); JEFE_DEPENDENCIA: jefe de la dependencia interesada; FECHA_SOLICITUD:
// fecha en que se pidió a la DRH (base de la anticipación mínima); CONFORMIDAD_TRABAJADOR: 'SI'/'NO'.
// ID_GRUPO (formato "HG-000001") agrupa las filas (una por día) que
// pertenecen a un mismo horario semanal. Es la clave que permite
// tratar ese conjunto de filas como UNA sola entidad lógica al
// editar, eliminar o mostrar en la lista de horarios, aunque en la
// hoja vivan como varias filas físicas (una por día activo).
//
// FECHA_INICIO / FECHA_FIN (en vez de una sola FECHA_VIGENCIA)
// permiten que un mismo empleado tenga varios horarios a lo largo
// del tiempo sin pisar al anterior: cada uno cubre un periodo, y
// FECHA_FIN vacía significa "vigente hasta nuevo aviso". El campo
// ESTADO (Vigente / Programado / Histórico) se calcula al leer,
// comparando esas fechas contra hoy, para que nunca quede
// desactualizado como pasaría si se guardara como texto fijo.

// Devuelve la hoja "BD_HORARIOS", creándola con sus encabezados si
// aún no existe (a diferencia de la hoja "tabla" principal, esta sí
// se autogenera para no depender de un paso manual de configuración).
function getHorariosSheet() {
  const ss = getSpreadsheet();
  let sheet = ss.getSheetByName(HORARIOS_SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(HORARIOS_SHEET_NAME);
    sheet.appendRow(HORARIOS_HEADERS);
    sheet.getRange(1, 1, 1, HORARIOS_HEADERS.length).setFontWeight('bold');
  } else {
    // Hoja ya existente (creada antes de TIPO_HORARIO/MOTIVOS): agrega los
    // encabezados nuevos en Q:R una sola vez, sin tocar los datos.
    const nuevos = HORARIOS_HEADERS.slice(16);
    const actuales = sheet.getRange(1, 17, 1, nuevos.length).getValues()[0];
    if (actuales.join('') === '') {
      sheet.getRange(1, 17, 1, nuevos.length).setValues([nuevos]).setFontWeight('bold');
    }
  }

  return sheet;
}

// Genera el siguiente ID_GRUPO secuencial: HG-000001, HG-000002...
function generarSiguienteIdGrupo(data) {
  let maxNum = 0;
  for (let i = 1; i < data.length; i++) {
    const id = String(data[i][0] || '');
    const match = id.match(/^HG-(\d+)$/i);
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNum) maxNum = num;
    }
  }
  return 'HG-' + String(maxNum + 1).padStart(6, '0');
}

// Convierte "YYYY-MM-DD" (input type=date) a Date a mediodía local,
// para evitar el clásico corrimiento de -1 día por zona horaria.
function parseFechaLocal(fechaStr) {
  if (!fechaStr) return null;
  const partes = String(fechaStr).split('-');
  if (partes.length !== 3) return null;
  return new Date(Number(partes[0]), Number(partes[1]) - 1, Number(partes[2]), 12, 0, 0);
}

// Calcula el ESTADO de un horario comparando su periodo de vigencia
// contra la fecha de hoy. Se calcula siempre al leer (nunca se
// guarda en la hoja) para que jamás quede desactualizado.
function calcularEstadoHorario(fechaInicio, fechaFin) {
  const hoy = new Date();
  hoy.setHours(12, 0, 0, 0);

  const inicio = parseFechaLocal(fechaInicio);
  const fin = fechaFin ? parseFechaLocal(fechaFin) : null;

  if (inicio && inicio > hoy) return 'Programado';
  if (fin && fin < hoy) return 'Histórico';
  return 'Vigente';
}

// Normaliza el CODE aceptando params.CODE o params.code (el frontend
// a veces manda uno u otro según la acción).
function getCodeParam(params) {
  return params.CODE || params.code || '';
}

// Recorre la data UNA sola vez (antes se recorría hasta 3 veces,
// una por cada campo a validar) construyendo flags de existencia
// y comparando en O(1) por fila, con salida temprana.
function validateDuplicates(params, data) {
  const wantDni = !!params.DNI;
  const wantId = !!params.ID_PERSONAL;
  const wantEmail = !!params.EMAIL_INSTITUCIONAL;

  if (!wantDni && !wantId && !wantEmail) return [];

  const found = { DNI: false, ID_PERSONAL: false, EMAIL_INSTITUCIONAL: false };

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (wantDni && !found.DNI && String(row[7]) === String(params.DNI)) found.DNI = true;
    if (wantId && !found.ID_PERSONAL && String(row[1]) === String(params.ID_PERSONAL)) found.ID_PERSONAL = true;
    if (wantEmail && !found.EMAIL_INSTITUCIONAL && String(row[15]) === String(params.EMAIL_INSTITUCIONAL)) found.EMAIL_INSTITUCIONAL = true;

    if ((!wantDni || found.DNI) && (!wantId || found.ID_PERSONAL) && (!wantEmail || found.EMAIL_INSTITUCIONAL)) break;
  }

  return Object.keys(found).filter(k => found[k]);
}

// ============================================================
// GENERAR SIGUIENTE CODE SECUENCIAL (P1, P2, P3... P57...)
// ============================================================
function generarSiguienteCode(data) {
  let maxNum = 0;

  for (let i = 1; i < data.length; i++) {
    const code = String(data[i][0] || '');
    const match = code.match(/^P(\d+)$/i);
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNum) maxNum = num;
    }
  }

  return 'P' + (maxNum + 1);
}

function findRowByCode(sheet, code, cachedData) {
  const data = cachedData || sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(code)) {
      return { rowIndex: i + 1, data: data[i] };
    }
  }

  return null;
}

// ============================================================
// OBTENER EMPLEADOS
// ============================================================

// sesion: la de quien hace la petición (ver handleRequest). Solo un
// administrador recibe los registros marcados ESTADO=Inactivo; una
// cuenta normal ni siquiera los recibe en la respuesta — no es solo
// que el checkbox "Mostrar inactivos" del frontend quede oculto para
// ella (ver js/personal/listado.js), es que el dato no sale del
// backend, así que tampoco se puede leer desde la consola del
// navegador ni quedan en el caché local (localStorage) de esa sesión.
function getEmployees(sesion) {
  try {
    const sheet = getSheet();
    const data = sheet.getDataRange().getValues();

    if (data.length < 2) {
      return createJsonResponse(true, 'No hay empleados registrados', []);
    }

    const headers = [
      'CODE', 'ID_PERSONAL', 'APE_PATERNO', 'APE_MATERNO', 'NOMBRES',
      'FEC_NACIMIENTO', 'SEXO', 'DNI', 'TELEFONO', 'DIRECCION',
      'PROFESION', 'PROGRAMA', 'CARGO', 'LUGAR_TRABAJO', 'TIPO_CONTRATO',
      'EMAIL_INSTITUCIONAL', 'TIPO_LABORATORIO', 'FECHA_VINCULACION',
      'INICIO_PERIODO', 'CESE_PERIODO', 'CANT_PERIODO', 'ESTADO'
    ];

    const esAdmin = !!(sesion && sesion.rol === 'admin');
    const employees = [];
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      if (!row[0] && !row[1]) continue;

      const employee = {};
      headers.forEach((header, index) => {
        employee[header] = row[index] || '';
      });

      // Mismo criterio que window.esPersonalActivo en el frontend: sin
      // ESTADO registrado (datos antiguos) se asume Activo.
      const activo = String(employee.ESTADO || 'Activo').trim().toUpperCase() !== 'INACTIVO';
      if (!activo && !esAdmin) continue;

      employees.push(employee);
    }

    return createJsonResponse(true, 'Empleados obtenidos exitosamente', employees);

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// ============================================================
// CREAR EMPLEADO
// ============================================================

function createEmployee(params) {
  try {
    const sheet = getSheet();
    const data = sheet.getDataRange().getValues();

    const duplicates = validateDuplicates(params, data);

    if (duplicates.length > 0) {
      return createJsonResponse(
        false,
        `Los siguientes campos ya existen: ${duplicates.join(', ')}`
      );
    }

    // Si viene un primer contrato, se valida ANTES de crear la ficha.
    const iniContrato = String(params.INICIO_PERIODO || '').trim();
    const ceseContrato = String(params.CESE_PERIODO || '').trim();
    if (iniContrato) {
      const errContrato = validarContrato_([], iniContrato, ceseContrato, String(params.FECHA_VINCULACION || '').trim(), '', true);
      if (errContrato) return createJsonResponse(false, errContrato);
    }

    const code = generarSiguienteCode(data);

    const newRow = [
      code,
      params.ID_PERSONAL || '',
      params.APE_PATERNO || '',
      params.APE_MATERNO || '',
      params.NOMBRES || '',
      params.FEC_NACIMIENTO || '',
      params.SEXO || '',
      params.DNI || '',
      params.TELEFONO || '',
      params.DIRECCION || '',
      params.PROFESION || '',
      params.PROGRAMA || '',
      params.CARGO || '',
      params.LUGAR_TRABAJO || '',
      params.TIPO_CONTRATO || '',
      params.EMAIL_INSTITUCIONAL || '',
      params.TIPO_LABORATORIO || '',
      params.FECHA_VINCULACION || iniContrato || '',
      '', // INICIO_PERIODO: lo escribe el contrato N.º 1 (BD_CONTRATOS)
      '', // CESE_PERIODO: idem
      '', // CANT_PERIODO: idem (se calcula)
      'Activo' // ESTADO: todo registro nuevo nace Activo; se inactiva luego con toggleEstadoPersonal (ver updateEmployee)
    ];

    sheet.appendRow(newRow);

    if (iniContrato) {
      insertarContrato_(getContratosSheet(), code, params.TIPO_CONTRATO, iniContrato, ceseContrato, 'Contrato inicial', params.__usuario);
    }

    const nombreCompleto = `${params.NOMBRES || ''} ${params.APE_PATERNO || ''} ${params.APE_MATERNO || ''}`.trim();
    registrarAuditoria(params.__usuario, 'CREAR', 'Personal', `Nuevo personal registrado: ${nombreCompleto || code} (${code})`, code);

    return createJsonResponse(true, 'Empleado creado exitosamente', { code });

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// ============================================================
// ACTUALIZAR EMPLEADO
// ============================================================

function updateEmployee(params) {
  try {
    const sheet = getSheet();

    const code = getCodeParam(params);
    if (!code) {
      return createJsonResponse(false, 'CODE es requerido');
    }

    const result = findRowByCode(sheet, code);

    if (!result) {
      return createJsonResponse(false, 'Empleado no encontrado');
    }

    const fieldMap = {
      'ID_PERSONAL': 1,
      'APE_PATERNO': 2,
      'APE_MATERNO': 3,
      'NOMBRES': 4,
      'FEC_NACIMIENTO': 5,
      'SEXO': 6,
      'DNI': 7,
      'TELEFONO': 8,
      'DIRECCION': 9,
      'PROFESION': 10,
      'PROGRAMA': 11,
      'CARGO': 12,
      'LUGAR_TRABAJO': 13,
      'TIPO_CONTRATO': 14,
      'EMAIL_INSTITUCIONAL': 15,
      'TIPO_LABORATORIO': 16,
      'FECHA_VINCULACION': 17,
      'INICIO_PERIODO': 18,
      'CESE_PERIODO': 19,
      'CANT_PERIODO': 20,
      'ESTADO': 21 // antes faltaba: el frontend ya enviaba este campo (toggleEstadoPersonal) pero se perdía silenciosamente al recargar, porque nunca se escribía en la hoja
    };

    // ---- Historial de contratos (ver Codigo_Contratos.gs) ----
    // INICIO_PERIODO / CESE_PERIODO / CANT_PERIODO ya no se editan a mano:
    // son el reflejo del contrato más reciente de BD_CONTRATOS. Las
    // renovaciones se registran con createContrato.
    const vincActual = formatearFechaSoloDia(result.data[17]);
    const vincNueva = params.FECHA_VINCULACION !== undefined ? formatearFechaSoloDia(params.FECHA_VINCULACION) : vincActual;
    if (vincActual && vincNueva !== vincActual) {
      return createJsonResponse(false, 'La fecha de primera vinculación no se puede modificar desde aquí. Use "Corregir vinculación" indicando el motivo.');
    }
    const contratosSheet = getContratosSheet();
    const yaTieneContratos = leerContratos_(contratosSheet, code).length > 0;
    const iniLegado = String(params.INICIO_PERIODO || '').trim();
    if (!yaTieneContratos && iniLegado) {
      // Ficha antigua sin historial: el período indicado pasa a ser el contrato N.º 1.
      const ceseLegado = String(params.CESE_PERIODO || '').trim();
      const errLegado = validarContrato_([], iniLegado, ceseLegado, vincNueva, '', true);
      if (errLegado) return createJsonResponse(false, errLegado);
      insertarContrato_(contratosSheet, code, params.TIPO_CONTRATO || result.data[14], iniLegado, ceseLegado, 'Registrado al actualizar la ficha', params.__usuario);
    }
    delete params.INICIO_PERIODO;
    delete params.CESE_PERIODO;
    delete params.CANT_PERIODO;
    if (vincActual) delete params.FECHA_VINCULACION; // ya definida: solo cambia con corregirVinculacion

    const updates = [];
    Object.keys(params).forEach(key => {
      if (fieldMap[key] !== undefined) {
        updates.push({
          col: fieldMap[key],
          value: params[key]
        });
      }
    });

    if (updates.length === 0) {
      return createJsonResponse(true, 'Sin cambios en la ficha');
    }

    updates.forEach(update => {
      sheet.getRange(result.rowIndex, update.col + 1).setValue(update.value);
    });

    const camposEditados = Object.keys(fieldMap).filter(k => updates.some(u => u.col === fieldMap[k]));
    registrarAuditoria(params.__usuario, 'ACTUALIZAR', 'Personal', `Personal ${code} — campos: ${camposEditados.join(', ')}`, code);

    return createJsonResponse(true, 'Empleado actualizado exitosamente');

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// ============================================================
// ELIMINAR EMPLEADO
// ============================================================

function deleteEmployee(params) {
  try {
    const sheet = getSheet();

    const code = getCodeParam(params);
    if (!code) {
      return createJsonResponse(false, 'CODE es requerido');
    }

    const result = findRowByCode(sheet, code);

    if (!result) {
      return createJsonResponse(false, 'Empleado no encontrado');
    }

    const nombreEliminado = `${result.data[4] || ''} ${result.data[2] || ''} ${result.data[3] || ''}`.trim();
    sheet.deleteRow(result.rowIndex);

    registrarAuditoria(params.__usuario, 'ELIMINAR', 'Personal', `Personal eliminado: ${nombreEliminado || code} (${code})`, code);

    return createJsonResponse(true, 'Empleado eliminado exitosamente');

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// ============================================================
// HORARIOS - REGISTRAR JORNADA LABORAL (horario semanal, por grupo)
// ============================================================
// El frontend arma una tabla con un horario independiente por día
// (ingreso, inicio/fin de refrigerio, salida y observación) y manda
// todos los días activos juntos en un solo parámetro DIAS_JSON:
//   [{"dia":"Lunes","ingreso":"08:00","inicioRef":"13:00",
//     "finRef":"14:00","salida":"17:00","obs":"","horas":"8.00"}, ...]
// Aquí se valida y se inserta UNA fila por día en BD_HORARIOS, todas
// compartiendo el mismo ID_GRUPO, el mismo periodo de vigencia
// (FECHA_INICIO/FECHA_FIN) y el mismo total semanal, para poder
// tratarlas como un solo registro lógico al editar, eliminar o
// mostrar en la lista de horarios.
function validarDiasHorario(params) {
  if (!params.CODE) return { error: 'CODE del empleado es requerido' };
  if (!params.FECHA_INICIO) return { error: 'La fecha de inicio de vigencia es requerida' };
  if (params.FECHA_FIN && params.FECHA_FIN < params.FECHA_INICIO) {
    return { error: 'La fecha de fin no puede ser anterior a la fecha de inicio' };
  }
  if (params.TIPO_HORARIO) {
    // Procedimiento INS-DRH-P-28: tipos válidos y reglas que no dependen de la pantalla.
    if (['Temporal', 'Permanente', 'Rotativo'].indexOf(params.TIPO_HORARIO) < 0) {
      return { error: 'Tipo de horario inválido (Temporal, Permanente o Rotativo)' };
    }
    if (params.TIPO_HORARIO === 'Temporal' && !params.FECHA_FIN) {
      return { error: 'El horario temporal requiere fecha de fin (periodo de vigencia)' };
    }
    if (params.TIPO_HORARIO === 'Rotativo' && params.SOLICITADO_POR && params.SOLICITADO_POR !== 'Jefe') {
      return { error: 'El horario rotativo solo lo solicita el jefe de la dependencia' };
    }
  }
  if (!params.DIAS_JSON) return { error: 'Debe indicar al menos un día con horario' };

  let dias;
  try {
    dias = JSON.parse(params.DIAS_JSON);
  } catch (e) {
    return { error: 'DIAS_JSON inválido' };
  }

  if (!Array.isArray(dias) || dias.length === 0) {
    return { error: 'Debe indicar al menos un día con horario' };
  }

  for (let i = 0; i < dias.length; i++) {
    const d = dias[i];
    if (!d.dia || !d.ingreso || !d.salida) {
      return { error: `El día "${d.dia || '(sin nombre)'}" no tiene ingreso/salida completos` };
    }
  }

  return { dias };
}

// Día calendario anterior a fechaISO ("YYYY-MM-DD") → "YYYY-MM-DD".
function diaAnteriorISO_(fechaISO) {
  const [y, m, d] = String(fechaISO).slice(0, 10).split('-').map(Number);
  const f = new Date(y, m - 1, d);
  f.setDate(f.getDate() - 1);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
}

// Encadena los horarios PERMANENTES de un empleado: al registrar/editar un
// permanente, el permanente inmediatamente anterior (el de mayor inicio que
// empieza antes) se cierra el DÍA ANTERIOR al inicio del nuevo, siempre que
// siguiera abierto (sin fin) o se traslapara. Los temporales/rotativos no se tocan.
function cerrarPermanenteAnterior_(sheet, code, idGrupoNuevo, tipo, fechaInicio) {
  if (tipo !== 'Permanente' || !fechaInicio) return;
  const data = sheet.getDataRange().getValues();
  const nuevoInicio = String(fechaInicio).slice(0, 10);
  let anterior = null; // { id, inicio, fin }
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (String(row[3]) !== String(code)) continue;
    if (String(row[0]) === String(idGrupoNuevo)) continue;
    if (String(row[16] || '') !== 'Permanente') continue;
    const inicio = formatearFechaSoloDia(row[6]);
    if (!inicio || inicio >= nuevoInicio) continue;
    if (!anterior || inicio > anterior.inicio) {
      anterior = { id: row[0], inicio: inicio, fin: formatearFechaSoloDia(row[7]) };
    }
  }
  if (!anterior) return;
  if (anterior.fin && anterior.fin < nuevoInicio) return; // ya cerrado antes del nuevo
  const nuevoFin = diaAnteriorISO_(nuevoInicio);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(anterior.id)) {
      const celda = sheet.getRange(i + 1, 8);
      celda.setNumberFormat('@');
      celda.setValue(nuevoFin);
    }
  }
}

function filaHorario(idGrupo, fechaRegistro, fechaActualizacion, params, d) {
  return [
    idGrupo,
    fechaRegistro,
    fechaActualizacion,
    params.CODE,
    params.ID_PERSONAL || '',
    params.EMPLEADO || '',
    params.FECHA_INICIO,
    params.FECHA_FIN || '',
    d.dia,
    d.ingreso,
    d.inicioRef || '',
    d.finRef || '',
    d.salida,
    d.horas || '',
    params.HORAS_SEMANA || '',
    d.obs || '',
    params.TIPO_HORARIO || '',
    params.MOTIVOS || '',
    params.SOLICITADO_POR || '',
    params.JEFE_DEPENDENCIA || '',
    params.FECHA_SOLICITUD || '',
    params.CONFORMIDAD_TRABAJADOR || '',
    params.SUSTENTOS || ''
  ];
}

// Crea un nuevo grupo de horario: genera un ID_GRUPO secuencial
// (HG-000001, HG-000002...) e inserta una fila por día activo. Un
// mismo empleado puede tener varios grupos a la vez (distintos
// periodos de vigencia) sin que uno reemplace al otro.
function createHorario(params) {
  try {
    const validacion = validarDiasHorario(params);
    if (validacion.error) return createJsonResponse(false, validacion.error);

    const sheet = getHorariosSheet();
    const data = sheet.getDataRange().getValues();
    const idGrupo = generarSiguienteIdGrupo(data);
    const ahora = new Date();

    validacion.dias.forEach(d => {
      sheet.appendRow(filaHorario(idGrupo, ahora, ahora, params, d));
    });
    cerrarPermanenteAnterior_(sheet, params.CODE, idGrupo, params.TIPO_HORARIO, params.FECHA_INICIO);

    registrarAuditoria(params.__usuario, 'CREAR', 'Horarios', `Horario creado para ${params.EMPLEADO || params.CODE} — ${validacion.dias.length} día(s), vigencia desde ${params.FECHA_INICIO} (${idGrupo})`, idGrupo);

    return createJsonResponse(true, `Horario registrado (${validacion.dias.length} día${validacion.dias.length === 1 ? '' : 's'})`, { ID_GRUPO: idGrupo });

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// Actualiza un grupo de horario existente: borra TODAS las filas que
// comparten el ID_GRUPO y las vuelve a insertar con los datos nuevos,
// conservando el mismo ID_GRUPO y la fecha de registro original. Se
// actualiza el conjunto completo (nunca una sola fila suelta) para
// que el grupo nunca quede en un estado a medias.
function updateHorario(params) {
  try {
    const idGrupo = params.ID_GRUPO || params.idGrupo;
    if (!idGrupo) {
      return createJsonResponse(false, 'ID_GRUPO es requerido para actualizar');
    }

    const validacion = validarDiasHorario(params);
    if (validacion.error) return createJsonResponse(false, validacion.error);

    const sheet = getHorariosSheet();
    const data = sheet.getDataRange().getValues();

    let fechaRegistroOriginal = null;
    const filasABorrar = [];
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === String(idGrupo)) {
        if (!fechaRegistroOriginal) fechaRegistroOriginal = data[i][1];
        filasABorrar.push(i + 1);
      }
    }

    if (filasABorrar.length === 0) {
      return createJsonResponse(false, 'No se encontró el horario a actualizar');
    }

    // Borra de abajo hacia arriba para no desfasar los índices de fila.
    for (let i = filasABorrar.length - 1; i >= 0; i--) {
      sheet.deleteRow(filasABorrar[i]);
    }

    const ahora = new Date();
    validacion.dias.forEach(d => {
      sheet.appendRow(filaHorario(idGrupo, fechaRegistroOriginal || ahora, ahora, params, d));
    });
    cerrarPermanenteAnterior_(sheet, params.CODE, idGrupo, params.TIPO_HORARIO, params.FECHA_INICIO);

    registrarAuditoria(params.__usuario, 'ACTUALIZAR', 'Horarios', `Horario actualizado para ${params.EMPLEADO || params.CODE} — ${validacion.dias.length} día(s) (${idGrupo})`, idGrupo);

    return createJsonResponse(true, 'Horario actualizado correctamente');

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// Elimina TODAS las filas de un grupo de horario (todas comparten el
// mismo ID_GRUPO).
function deleteHorario(params) {
  try {
    const idGrupo = params.ID_GRUPO || params.idGrupo;
    if (!idGrupo) {
      return createJsonResponse(false, 'ID_GRUPO es requerido');
    }

    const sheet = getHorariosSheet();
    const data = sheet.getDataRange().getValues();

    const filasABorrar = [];
    let empleadoBorrado = '';
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === String(idGrupo)) {
        filasABorrar.push(i + 1);
        if (!empleadoBorrado) empleadoBorrado = data[i][5] || data[i][3];
      }
    }

    if (filasABorrar.length === 0) {
      return createJsonResponse(false, 'No se encontró el horario a eliminar');
    }

    for (let i = filasABorrar.length - 1; i >= 0; i--) {
      sheet.deleteRow(filasABorrar[i]);
    }

    registrarAuditoria(params.__usuario, 'ELIMINAR', 'Horarios', `Horario eliminado de ${empleadoBorrado} (${idGrupo})`, idGrupo);

    return createJsonResponse(true, 'Horario eliminado correctamente');

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// Arma el objeto "grupo" (cabecera + DIAS anidados + ESTADO
// calculado) a partir de las filas físicas de un mismo ID_GRUPO.
// Esta misma forma alimenta tanto la tabla resumen de "Lista de
// Horarios" como la reconstrucción del modal al editar.
// Normaliza una celda de fecha a "YYYY-MM-DD" sin importar si Sheets
// la guardó como texto plano o si la autoconvirtió a un objeto Date
// (que es lo que pasa cuando el texto "parece" una fecha). Sin esto,
// JSON.stringify serializa el Date como ISO completo con hora
// ("2026-08-03T05:00:00.000Z"), que es un formato que ni el <input
// type="date"> del modal ni la vista de vigencia saben interpretar.
function formatearFechaSoloDia(valor) {
  if (!valor) return '';
  if (valor instanceof Date) {
    const y = valor.getFullYear();
    const m = String(valor.getMonth() + 1).padStart(2, '0');
    const d = String(valor.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  // Si ya es texto "YYYY-MM-DD..." (u otro formato con hora pegada),
  // nos quedamos solo con los primeros 10 caracteres.
  return String(valor).slice(0, 10);
}

// Igual que formatearFechaSoloDia, pero para columnas de hora
// ("HORA_INGRESO", "INICIO_REFRIGERIO", etc.). Sheets puede
// autoconvertir un texto como "08:00" a un valor de hora interno
// (que Apps Script devuelve como Date con fecha 1899-12-30 + esa
// hora); esto lo vuelve a dejar como "HH:MM" de forma consistente.
function formatearHoraSoloHHMM(valor) {
  if (!valor) return '';
  if (valor instanceof Date) {
    const h = String(valor.getHours()).padStart(2, '0');
    const m = String(valor.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
  // (v144) "08:00 (no registro)" (hora tomada de la jornada en Permisos) se conserva completa.
  if (/\(no registro\)/i.test(String(valor))) return String(valor).trim();
  return String(valor).slice(0, 5);
}

function armarGrupoDesdeFilas(idGrupo, filas) {
  const primera = filas[0];
  const grupo = {
    ID_GRUPO: idGrupo,
    FECHA_REGISTRO: primera[1] instanceof Date ? primera[1].toISOString() : (primera[1] || ''),
    FECHA_ACTUALIZACION: primera[2] instanceof Date ? primera[2].toISOString() : (primera[2] || ''),
    CODE: primera[3] || '',
    ID_PERSONAL: primera[4] || '',
    EMPLEADO: primera[5] || '',
    FECHA_INICIO: formatearFechaSoloDia(primera[6]),
    FECHA_FIN: formatearFechaSoloDia(primera[7]),
    HORAS_SEMANA: primera[14] || '',
    TIPO_HORARIO: primera[16] || '',
    MOTIVOS: primera[17] || '',
    SOLICITADO_POR: primera[18] || '',
    JEFE_DEPENDENCIA: primera[19] || '',
    FECHA_SOLICITUD: formatearFechaSoloDia(primera[20]),
    CONFORMIDAD_TRABAJADOR: primera[21] || '',
    SUSTENTOS: primera[22] || '',
    DIAS: filas.map(row => ({
      dia: row[8] || '',
      ingreso: formatearHoraSoloHHMM(row[9]),
      inicioRef: formatearHoraSoloHHMM(row[10]),
      finRef: formatearHoraSoloHHMM(row[11]),
      salida: formatearHoraSoloHHMM(row[12]),
      horas: row[13] || '',
      obs: row[15] || ''
    }))
  };
  grupo.ESTADO = calcularEstadoHorario(grupo.FECHA_INICIO, grupo.FECHA_FIN);
  return grupo;
}

// ESTADO coherente por empleado (se calcula sobre TODOS los grupos de cada CODE):
//  - Programado: todavía no inicia.
//  - Vigente: el ÚLTIMO horario base (no temporal) ya iniciado; un temporal lo es mientras
//    dura su rango.
//  - Histórico: los horarios base anteriores al último (aunque no tengan fecha de fin) y los
//    que ya vencieron.
function aplicarEstadosVigencia_(grupos) {
  const hoy = Utilities.formatDate(new Date(), 'GMT-5', 'yyyy-MM-dd');
  const porCode = {};
  grupos.forEach(g => { (porCode[g.CODE] = porCode[g.CODE] || []).push(g); });
  Object.keys(porCode).forEach(code => {
    const baseIniciados = porCode[code]
      .filter(g => g.TIPO_HORARIO !== 'Temporal' && g.TIPO_HORARIO !== 'Rotativo' && g.FECHA_INICIO && g.FECHA_INICIO <= hoy)
      .sort((a, b) => (a.FECHA_INICIO + '|' + (a.FECHA_REGISTRO || '')).localeCompare(b.FECHA_INICIO + '|' + (b.FECHA_REGISTRO || '')));
    baseIniciados.forEach((g, i) => { if (i < baseIniciados.length - 1) g.ESTADO = 'Histórico'; });
  });
  return grupos;
}

// Lista los horarios registrados, agrupados por ID_GRUPO (no una
// fila plana por día). Si se pasa "code" filtra solo los del
// empleado indicado (para el listado dentro de la Lista de Horarios
// y para el panel "Horarios de este empleado" dentro del modal).
function getHorariosAgrupados(params) {
  try {
    const sheet = getHorariosSheet();
    const data = sheet.getDataRange().getValues();

    if (data.length < 2) {
      return createJsonResponse(true, 'No hay horarios registrados', []);
    }

    const filtroCode = params.code || params.CODE || '';
    const filasPorGrupo = {};
    const orden = [];

    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const idGrupo = row[0];
      if (!idGrupo) continue;
      if (filtroCode && String(row[3]) !== String(filtroCode)) continue;

      if (!filasPorGrupo[idGrupo]) {
        filasPorGrupo[idGrupo] = [];
        orden.push(idGrupo);
      }
      filasPorGrupo[idGrupo].push(row);
    }

    const horarios = orden
      .map(idGrupo => armarGrupoDesdeFilas(idGrupo, filasPorGrupo[idGrupo]))
      .reverse(); // más recientes primero
    aplicarEstadosVigencia_(horarios);

    return createJsonResponse(true, 'Horarios obtenidos exitosamente', horarios);

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// Obtiene UN solo grupo completo por su ID_GRUPO (para reconstruir
// el modal cuando el usuario presiona "Editar"). Siempre se lee
// desde BD_HORARIOS -nunca desde lo que haya quedado en el navegador-
// para garantizar que el modal se rellene con el dato más reciente.
function getHorarioGrupo(params) {
  try {
    const idGrupo = params.idGrupo || params.ID_GRUPO;
    if (!idGrupo) {
      return createJsonResponse(false, 'ID_GRUPO es requerido');
    }

    const sheet = getHorariosSheet();
    const data = sheet.getDataRange().getValues();

    const filas = [];
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === String(idGrupo)) filas.push(data[i]);
    }

    if (filas.length === 0) {
      return createJsonResponse(false, 'No se encontró el horario solicitado');
    }

    return createJsonResponse(true, 'Horario obtenido exitosamente', armarGrupoDesdeFilas(idGrupo, filas));

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}
// ============================================================
// SOLICITUD DE CAMBIO DE HORARIO — generación automática
// (pegar este bloque en Codigo_corregido.gs, después de
// getHorarioGrupo(), es decir después de la línea ~1080)
// ============================================================
// Mantiene el diseño ORIGINAL del formato en Excel: la plantilla
// vive como un Google Sheet (mismo layout que
// FORMATO_Solicitud_..._V2.xlsx, subido/convertido una sola vez a
// Sheets). Por cada solicitud se saca una COPIA de esa plantilla,
// se llenan solo las celdas que el sistema puede saber con certeza,
// se exporta como XLSX o PDF, y la copia temporal se borra.
//
// CONFIGURACIÓN REQUERIDA (una sola vez):
// 1. Abrir FORMATO_Solicitud_..._V2.xlsx con Google Sheets (Drive
//    la convierte automáticamente) y guardarla en cualquier carpeta
//    de la MISMA cuenta que ejecuta este script.
// 2. Copiar su ID (lo que va después de /d/ en la URL) y pegarlo
//    abajo, en PLANTILLA_SOLICITUD_HORARIO_ID.
const PLANTILLA_SOLICITUD_HORARIO_ID = '1vuu6i9YoYPUwCWrzaK75yv4OcIkSbJ-FnbQDL4L-kfU';

// Mapeo centralizado celda -> dato. Si el día de mañana cambia el
// diseño del formato, solo se toca esto (no hay celdas "mágicas"
// sueltas en medio del código).
const CELDAS_SOLICITUD_HORARIO = {
  EMPLEADO: 'A9',            // NOMBRE DEL TRABAJADOR (A9:D9)
  ID_PERSONAL: 'E9',         // ID
  UNIDAD_ORGANICA: 'F9',     // UNIDAD ORGÁNICA (F9:I9)
  HORARIO_VIGENTE: 'B10',    // B10:I10
  JEFE_DEPENDENCIA: 'B11',   // JEFE DE LA DEPENDENCIA INTERESADA (B11:I11)
  // MARCAR CON UNA X
  TIPO_TEMPORAL: 'B14',
  TIPO_PERMANENTE: 'B15',
  TIPO_ROTATIVO: 'B16',
  // INDICAR LA FECHA: temporal tiene inicio y fin; permanente solo inicio (D15:F15 combinada)
  FECHA_INICIO_TEMPORAL: 'D14',
  FECHA_FIN_TEMPORAL: 'F14',
  FECHA_INICIO_PERMANENTE: 'D15',
  // MOTIVO: social (personales-familiares) / técnico (necesidad operativa del área)
  MOTIVO_SOCIAL: 'H14',
  MOTIVO_TECNICO: 'H15',
  HORARIO_PROPUESTO: 'B17',  // B17:I17
  SUSTENTO: 'A19',           // SUSTENTO DEL MOTIVO DE LA SOLICITUD (A19:I26)
  FECHA_SOLICITUD: 'H31'     // FECHA DE LA SOLICITUD A LA DRH (campo del formulario)
};

// Copia del grupo con solo los días indicados (para mostrar el horario VIGENTE
// únicamente en los días que cambia un horario propuesto temporal).
function grupoSoloDias_(grupo, nombresDias) {
  if (!grupo) return null;
  const set = {};
  nombresDias.forEach(n => { set[n] = true; });
  const dias = (grupo.DIAS || []).filter(d => set[d.dia]);
  const horas = dias.reduce((t, d) => t + (parseFloat(d.horas) || 0), 0);
  return Object.assign({}, grupo, { DIAS: dias, HORAS_SEMANA: horas ? horas.toFixed(2) : '' });
}

// Busca la fila del empleado en "tabla" por CODE. Se hace directo
// aquí (en vez de pasar por getEmployees()+createJsonResponse) para
// no tener que desempaquetar un ContentService.TextOutput dentro de
// otra función del servidor.
function buscarEmpleadoPorCode_(code) {
  const sheet = getSheet();
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(code)) {
      return {
        CODE: data[i][0], ID_PERSONAL: data[i][1],
        APE_PATERNO: data[i][2], APE_MATERNO: data[i][3], NOMBRES: data[i][4],
        LUGAR_TRABAJO: data[i][13], TIPO_LABORATORIO: data[i][16]
      };
    }
  }
  return null;
}

// Igual que getHorariosAgrupados(), pero devuelve el arreglo de
// grupos directamente (no envuelto en createJsonResponse), para
// poder reutilizar armarGrupoDesdeFilas() desde el servidor sin
// tener que parsear JSON de vuelta.
function obtenerGruposHorarioPorCode_(code) {
  const sheet = getHorariosSheet();
  const data = sheet.getDataRange().getValues();
  const filasPorGrupo = {};
  const orden = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const idGrupo = row[0];
    if (!idGrupo) continue;
    if (String(row[3]) !== String(code)) continue;
    if (!filasPorGrupo[idGrupo]) { filasPorGrupo[idGrupo] = []; orden.push(idGrupo); }
    filasPorGrupo[idGrupo].push(row);
  }

  return aplicarEstadosVigencia_(orden.map(idGrupo => armarGrupoDesdeFilas(idGrupo, filasPorGrupo[idGrupo])));
}

// Mismo formato de texto que ya usa HorarioExport.aTextoLegible() en
// el frontend (js/horarios/horario-export.js), reescrito aquí para
// el servidor porque el PDF/XLSX se arma en Apps Script, no en el
// navegador.
function textoHorarioGrupo_(grupo) {
  if (!grupo) return '';
  // Formato compacto para la celda del formato oficial: días consecutivos con el
  // mismo horario van en una sola línea ("Lunes a Viernes: 08:00 a 17:48 (ref. 13:00-14:00)").
  const orden = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  const dias = (grupo.DIAS || []).slice().sort((a, b) => orden.indexOf(a.dia) - orden.indexOf(b.dia));
  const firma = d => `${d.ingreso}|${d.inicioRef || ''}|${d.finRef || ''}|${d.salida}`;
  const bloques = [];
  dias.forEach(d => {
    const ult = bloques[bloques.length - 1];
    if (ult && firma(ult.fin) === firma(d) && orden.indexOf(d.dia) === orden.indexOf(ult.fin.dia) + 1) ult.fin = d;
    else bloques.push({ ini: d, fin: d });
  });
  const lineas = bloques.map(b => {
    const nombre = b.ini.dia === b.fin.dia ? b.ini.dia : (orden.indexOf(b.fin.dia) - orden.indexOf(b.ini.dia) === 1 ? `${b.ini.dia} y ${b.fin.dia}` : `${b.ini.dia} a ${b.fin.dia}`);
    let l = `${nombre}: ${b.ini.ingreso} a ${b.ini.salida}`;
    if (b.ini.inicioRef || b.ini.finRef) l += ` (refrigerio ${b.ini.inicioRef || '—'}-${b.ini.finRef || '—'})`;
    return l;
  });
  return lineas.join('\n');
}
function textoHorarioGrupoDetalle_(grupo) {
  if (!grupo) return '';
  const lineas = (grupo.DIAS || []).map(d => {
    let l = `${d.dia}: ${d.ingreso}`;
    if (d.inicioRef || d.finRef) l += ` (ref. ${d.inicioRef || '—'}-${d.finRef || '—'})`;
    l += ` a ${d.salida}`;
    return l;
  });
  const total = grupo.HORAS_SEMANA ? `\nTotal semanal: ${grupo.HORAS_SEMANA}h` : '';
  return lineas.join('\n') + total;
}

// Junta las OBSERVACIONES cargadas por día en el módulo Horarios
// (mismo campo "obs" que se ve en el modal/página web, columna P de
// BD_HORARIOS) en un solo texto para la celda A19 de la Solicitud.
// Si todos los días con observación comparten exactamente el mismo
// texto (caso más común: una sola observación aplicada a todo el
// horario), se muestra una sola vez; si varían día a día, se listan
// una por línea con el día delante.
function observacionesGrupo_(grupo) {
  if (!grupo) return '';
  // Sustento = motivos marcados (viñetas) + detalle escrito.
  const marcados = String(grupo.SUSTENTOS || '').split('|').map(x => x.trim()).filter(Boolean);
  if (marcados.length) {
    const detalle = observacionesGrupoDetalle_(grupo);
    return marcados.map(t => '• ' + t).join('\n') + (detalle ? '\n' + detalle : '');
  }
  return observacionesGrupoDetalle_(grupo);
}
function observacionesGrupoDetalle_(grupo) {
  if (!grupo) return '';
  const conObs = (grupo.DIAS || []).filter(d => d.obs);
  if (conObs.length === 0) return '';
  const textos = conObs.map(d => d.obs);
  const todasIguales = textos.every(t => t === textos[0]);
  if (todasIguales) return textos[0];
  return conObs.map(d => `${d.dia}: ${d.obs}`).join('\n');
}

// Exporta un Spreadsheet (por ID) usando la URL de exportación
// nativa de Sheets. formato: 'xlsx' o 'pdf'.
function exportarSpreadsheet_(spreadsheetId, formato) {
  let url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=${formato}`;
  if (formato === 'pdf') {
    url += '&size=A4&portrait=true&fitw=true&gridlines=false&printtitle=false&sheetnames=false&top_margin=0.3&bottom_margin=0.3';
  }
  const response = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }
  });
  return response.getBlob();
}

// ============================================================
// ACCIÓN PRINCIPAL: generarSolicitudHorario
// params esperados: code, formato ('xlsx' | 'pdf', default 'pdf')
// ============================================================
function generarSolicitudHorario(params) {
  try {
    const code = getCodeParam(params);
    if (!code) return createJsonResponse(false, 'Falta el parámetro code');

    // Nota: el botón de PDF se quitó de la UI porque el endpoint de
    // exportación a PDF de Sheets a veces devuelve un 500 justo
    // después de copiar el archivo (propagación del lado de
    // Google). Se deja 'pdf' como opción del backend por si algún
    // día se retoma con un retry, pero el default ahora es 'xlsx'
    // para que cualquier llamada sin este parámetro caiga en la
    // opción confiable.
    const formato = (params.formato === 'pdf') ? 'pdf' : 'xlsx';

    const empleado = buscarEmpleadoPorCode_(code);
    if (!empleado) return createJsonResponse(false, 'Empleado no encontrado');

    const grupos = obtenerGruposHorarioPorCode_(code);
    if (!grupos.length) {
      return createJsonResponse(false, 'El empleado no tiene horarios registrados en el sistema');
    }
    // HORARIO PROPUESTO = el grupo indicado por idGrupo (cada cambio de horario genera SU
    // solicitud). Sin idGrupo se toma el último registrado (botón general «Solicitud (Excel)»).
    const idGrupo = params.idGrupo || params.ID_GRUPO || '';
    const porRegistro = grupos.slice().sort((a, b) =>
      new Date(a.FECHA_REGISTRO || a.FECHA_INICIO) - new Date(b.FECHA_REGISTRO || b.FECHA_INICIO));
    const propuesto = idGrupo
      ? grupos.find(g => String(g.ID_GRUPO) === String(idGrupo))
      : porRegistro[porRegistro.length - 1];
    if (!propuesto) return createJsonResponse(false, 'No se encontró el horario indicado');

    // HORARIO VIGENTE = el horario base (no temporal) del empleado que rige al empezar el
    // propuesto: el que cubre su fecha de inicio o, si ninguno la cubre (p. ej. ya se cerró
    // al registrar el nuevo permanente), el último que empezó antes.
    const ini = String(propuesto.FECHA_INICIO || '').slice(0, 10);
    const base = grupos
      .filter(g => g.ID_GRUPO !== propuesto.ID_GRUPO && g.TIPO_HORARIO !== 'Temporal' && g.TIPO_HORARIO !== 'Rotativo')
      .sort((a, b) => String(a.FECHA_INICIO).localeCompare(String(b.FECHA_INICIO)));
    const antes = base.filter(g => String(g.FECHA_INICIO).slice(0, 10) <= ini);
    const cubre = antes.filter(g => !g.FECHA_FIN || String(g.FECHA_FIN).slice(0, 10) >= ini);
    const vigente = cubre[cubre.length - 1] || antes[antes.length - 1] || null;
    // Propuesto TEMPORAL (ej. solo lunes, miércoles y viernes): el vigente se muestra
    // únicamente en esos mismos días, para comparar lo que realmente cambia.
    const vigenteMostrar = (propuesto.TIPO_HORARIO === 'Temporal' && vigente)
      ? grupoSoloDias_(vigente, (propuesto.DIAS || []).map(d => d.dia))
      : vigente;

    // 1. Copiar la plantilla (nunca se edita el original)
    const nombreCopia = `Solicitud_${code}_${Utilities.formatDate(new Date(), 'GMT-5', 'yyyyMMdd_HHmmss')}`;
    const copiaFile = DriveApp.getFileById(PLANTILLA_SOLICITUD_HORARIO_ID).makeCopy(nombreCopia);
    const copia = SpreadsheetApp.openById(copiaFile.getId());
    const hoja = copia.getSheets()[0];
    const C = CELDAS_SOLICITUD_HORARIO;

    const fmtFecha = iso => {
      const t = String(iso || '').slice(0, 10).split('-');
      return t.length === 3 ? `${t[2]}/${t[1]}/${t[0]}` : '';
    };
    // Escribe texto con ajuste de línea y altura suficiente para sus líneas.
    const escribirTexto = (celda, texto, fila) => {
      const r = hoja.getRange(celda);
      r.setValue(texto).setWrap(true).setVerticalAlignment('middle');
      const lineas = String(texto).split('\n').length;
      if (fila && lineas > 1) hoja.setRowHeight(fila, Math.max(hoja.getRowHeight(fila), lineas * 16));
    };

    // 2. SECCIÓN I — datos del trabajador y del cambio
    hoja.getRange(C.EMPLEADO).setValue(`${empleado.APE_PATERNO} ${empleado.APE_MATERNO} ${empleado.NOMBRES}`.trim());
    hoja.getRange(C.ID_PERSONAL).setValue(empleado.ID_PERSONAL);
    // Unidad orgánica: siempre la Oficina de Gestión de Laboratorios + el tipo de laboratorio
    // (Medicina y Ciencias de la Salud / Generales), según el caso del trabajador.
    const tipoLab = String(empleado.TIPO_LABORATORIO || '').trim();
    const sufijo = /general/i.test(tipoLab) ? 'Generales' : 'Medicina y Ciencias de la Salud';
    hoja.getRange(C.UNIDAD_ORGANICA).setValue(`Oficina de Gestión de Laboratorios - ${sufijo}`).setWrap(true);
    if (propuesto.JEFE_DEPENDENCIA) hoja.getRange(C.JEFE_DEPENDENCIA).setValue(propuesto.JEFE_DEPENDENCIA);

    if (vigenteMostrar) {
      let tv = textoHorarioGrupo_(vigenteMostrar);
      // Coherencia: si el propuesto (temporal) usa un día en que el vigente no tenía horario, se indica.
      if (propuesto.TIPO_HORARIO === 'Temporal') {
        const tiene = {}; (vigente.DIAS || []).forEach(d => { tiene[d.dia] = true; });
        const faltan = (propuesto.DIAS || []).map(d => d.dia).filter(d => !tiene[d]);
        if (faltan.length) tv += (tv ? '\n' : '') + faltan.join(', ') + ': sin horario (descanso)';
      }
      escribirTexto(C.HORARIO_VIGENTE, tv, 10);
    }
    escribirTexto(C.HORARIO_PROPUESTO, textoHorarioGrupo_(propuesto), 17);
    escribirTexto(C.SUSTENTO, observacionesGrupo_(propuesto), null);

    // MARCAR CON UNA X + INDICAR LA FECHA
    const tipo = propuesto.TIPO_HORARIO || '';
    if (tipo === 'Temporal') {
      hoja.getRange(C.TIPO_TEMPORAL).setValue('X');
      hoja.getRange(C.FECHA_INICIO_TEMPORAL).setValue(fmtFecha(propuesto.FECHA_INICIO));
      hoja.getRange(C.FECHA_FIN_TEMPORAL).setValue(fmtFecha(propuesto.FECHA_FIN));
    } else if (tipo === 'Permanente') {
      hoja.getRange(C.TIPO_PERMANENTE).setValue('X');
      hoja.getRange(C.FECHA_INICIO_PERMANENTE).setValue(fmtFecha(propuesto.FECHA_INICIO));
    } else if (tipo === 'Rotativo') {
      hoja.getRange(C.TIPO_ROTATIVO).setValue('X'); // el formato pide adjuntar el cuadro de rotaciones
    }

    // MOTIVO (procedimiento 8: trabajador → social; jefe → técnico)
    const motivos = String(propuesto.MOTIVOS || '').split(',').map(x => x.trim().toUpperCase());
    if (motivos.indexOf('PERSONAL') >= 0) hoja.getRange(C.MOTIVO_SOCIAL).setValue('X');
    if (motivos.indexOf('OPERATIVO') >= 0) hoja.getRange(C.MOTIVO_TECNICO).setValue('X');
    // FECHA DE LA SOLICITUD A LA DRH (dd/mm/aaaa) en H31
    if (propuesto.FECHA_SOLICITUD) hoja.getRange(C.FECHA_SOLICITUD).setValue(fmtFecha(propuesto.FECHA_SOLICITUD));
    // SECCIÓN II (firma y fecha del jefe) y SECCIÓN III (opinión DRRHH) quedan en blanco: son firmas.

    SpreadsheetApp.flush();

    // 3. Exportar y limpiar la copia temporal
    const fechaArchivo = Utilities.formatDate(new Date(), 'GMT-5', 'yyyyMMdd');
    const nombreArchivo = `Solicitud_cambio_horario_${empleado.NOMBRES}_${empleado.APE_PATERNO}_${fechaArchivo}`
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // quitar tildes/diacríticos
      .replace(/[^a-zA-Z0-9_]+/g, '_') // reemplazar espacios y símbolos no válidos en nombre de archivo
      .replace(/_+/g, '_') // colapsar guiones bajos repetidos
      .replace(/^_|_$/g, ''); // quitar guiones bajos al inicio/fin
    const blob = exportarSpreadsheet_(copiaFile.getId(), formato)
      .setName(`${nombreArchivo}.${formato}`);
    copiaFile.setTrashed(true);

    registrarAuditoria(
      params.__usuario, 'GENERAR', 'Horarios',
      `Solicitud de cambio de horario generada (${formato}) para ${code}`, code
    );

    return createJsonResponse(true, 'Solicitud generada correctamente', {
      filename: blob.getName(),
      mimeType: blob.getContentType(),
      base64: Utilities.base64Encode(blob.getBytes())
    });

  } catch (error) {
    return createJsonResponse(false, error.toString());
  }
}

// Nota: esta acción no está en WRITE_ACTIONS porque no modifica
// BD_HORARIOS ni "tabla", solo lee y genera un archivo aparte. Si
// en el futuro prefieres exigir la API key igual (por ser una
// acción "pesada"), agrégala a WRITE_ACTIONS sin problema — el
// código ya lo soporta porque el frontend puede mandar params.key.

// ============================================================
// FUNCIONES PARA PRUEBAS
// ============================================================
// Ahora que toda acción exige sesión, las pruebas primero inician
// sesión con el usuario "admin" de ejemplo (ver getUsersSheet) para
// obtener un token válido y así poder llamar al resto de acciones.

// ============================================================
// MIGRACIÓN ÚNICA: voltear columnas O/P en BD_HORARIOS
// ============================================================
// Antes de este fix, cada fila se guardó con OBSERVACION en la
// columna O y HORAS_SEMANA en la columna P (al revés de lo que debe
// ser). Esta función corrige TODAS las filas ya existentes en la
// hoja (encabezado + datos), intercambiando el contenido de esas
// dos columnas, para que queden acordes al nuevo orden que ya usan
// filaHorario()/armarGrupoDesdeFilas() (HORAS_SEMANA en O,
// OBSERVACION en P).
//
// CÓMO USARLA (una sola vez, después de subir este código):
// 1. Abre el editor de Apps Script.
// 2. Selecciona esta función (migrarColumnasObservacionHorasSemana)
//    en el desplegable de funciones, junto al botón ▶ Ejecutar.
// 3. Ejecútala una vez y revisa el Log (Ver > Registros) para
//    confirmar cuántas filas se corrigieron.
// 4. Verifica en la hoja BD_HORARIOS que la columna O ahora tenga
//    horas ("8.80h"-like) y la P tenga las observaciones de texto.
// 5. Puedes borrar esta función después si quieres, no la usa el
//    resto del sistema.
function migrarColumnasObservacionHorasSemana() {
  const sheet = getHorariosSheet();
  const filas = sheet.getLastRow();
  if (filas < 1) {
    Logger.log('Hoja vacía, nada que migrar.');
    return;
  }

  // Encabezado (fila 1): confirma que diga HORAS_SEMANA en O y
  // OBSERVACION en P; si ya está así, no lo toca de nuevo.
  const encabezado = sheet.getRange(1, 15, 1, 2).getValues()[0];
  if (encabezado[0] !== 'HORAS_SEMANA') {
    sheet.getRange(1, 15, 1, 2).setValues([['HORAS_SEMANA', 'OBSERVACION']]);
  }

  if (filas < 2) {
    Logger.log('Solo hay encabezado, no hay filas de datos que migrar.');
    return;
  }

  const rango = sheet.getRange(2, 15, filas - 1, 2); // columnas O:P, desde fila 2
  const valores = rango.getValues();
  const volteados = valores.map(fila => [fila[1], fila[0]]); // [P, O] -> nuevo [O, P]
  rango.setValues(volteados);

  Logger.log(`Migración completa: ${volteados.length} fila(s) de BD_HORARIOS corregidas (O↔P).`);
}

function testLoginYObtenerToken() {
  const result = login({ usuario: 'admin', password: 'admin123' });
  const data = JSON.parse(result.getContent());
  Logger.log(data);
  return data.success ? data.data.token : null;
}

function testCreateEmployee() {
  const token = testLoginYObtenerToken();
  const params = {
    action: 'create',
    key: API_KEY,
    token: token,
    ID_PERSONAL: '12345',
    APE_PATERNO: 'Pérez',
    APE_MATERNO: 'García',
    NOMBRES: 'Juan',
    DNI: '12345678',
    TELEFONO: '987654321',
    DIRECCION: 'Av. Principal 123',
    PROFESION: 'Ingeniero',
    PROGRAMA: 'Sistemas',
    CARGO: 'Desarrollador',
    LUGAR_TRABAJO: 'Oficina Central',
    TIPO_CONTRATO: 'Indefinido',
    EMAIL_INSTITUCIONAL: 'juan.perez@empresa.com',
    TIPO_LABORATORIO: 'Desarrollo',
    FECHA_VINCULACION: '2024-01-01',
    INICIO_PERIODO: '2024-01-01',
    CESE_PERIODO: '2025-01-01',
    CANT_PERIODO: '12'
  };

  const result = doGet({ parameter: params });
  Logger.log(result.getContent());
}

function testListEmployees() {
  const token = testLoginYObtenerToken();
  const result = doGet({ parameter: { action: 'list', token: token } });
  Logger.log(result.getContent());
}

function testUpdateEmployee() {
  const token = testLoginYObtenerToken();
  const params = {
    action: 'update',
    key: API_KEY,
    token: token,
    CODE: 'EMP12345678',
    NOMBRES: 'Juan Carlos',
    TELEFONO: '999888777'
  };

  const result = doGet({ parameter: params });
  Logger.log(result.getContent());
}

function testDeleteEmployee() {
  const token = testLoginYObtenerToken();
  const params = {
    action: 'delete',
    key: API_KEY,
    token: token,
    code: 'EMP12345678'
  };

  const result = doGet({ parameter: params });
  Logger.log(result.getContent());
}

function testVacacionesFlujoCompleto() {
  const token = testLoginYObtenerToken();

  const creado = JSON.parse(doGet({ parameter: {
    action: 'createVacacion', key: API_KEY, token: token,
    CODE: 'P1', ID_PERSONAL: '12345', EMPLEADO: 'Pérez García, Juan',
    PERIODO_VACACIONAL: '2025-2026', DIAS_ASIGNADOS: '30', FECHA_LIMITE: '2026-12-31'
  } }).getContent());
  Logger.log(creado);
  const idVacacion = creado.data.ID_VACACION;

  const goce = JSON.parse(doGet({ parameter: {
    action: 'registrarGoceVacacion', key: API_KEY, token: token,
    ID_VACACION: idVacacion, FECHA_INICIO: '2025-12-10', FECHA_FIN: '2025-12-24', DIAS_TOMADOS: '15'
  } }).getContent());
  Logger.log(goce);

  const lista = JSON.parse(doGet({ parameter: { action: 'listVacaciones', token: token, code: 'P1' } }).getContent());
  Logger.log(lista);
}