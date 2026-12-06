(function () {
  'use strict';

  var AUTH_BASE = 'https://api.educraft.cz';
  var WALLET = AUTH_BASE + '/wallet';
  var LOGIN = 'https://login.educraft.cz/';
  var UCITELSKE_SKUPINY = ['teacher', 'assistant', 'admin', 'superadmin'];
  var HRA = 'openttd.html';
  // Listek je jednorazovy a plati 120 s; ramecek dostane cerstvy pred kazdym pripojenim.
  var OBNOVA_LISTKU_MS = 90 * 1000;
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  var titulekEl = document.getElementById('titulek');
  var zpravaEl  = document.getElementById('zprava');
  var chybaEl   = document.getElementById('chyba');
  var odkazEl   = document.getElementById('odkaz');
  var tridyEl   = document.getElementById('tridy');
  var hraEl     = document.getElementById('hra');

  // Jazyk UI: cookie educraft_lang (nastavuji ji ostatni appky na .educraft.cz), jinak cs; nikdy navigator.language.
  var LANG = (/(?:^|;\s*)educraft_lang=(cs|en|es|sk|de)(?:;|$)/.exec(document.cookie || '') || [])[1] || 'cs';

  // Texty na ceste zaka a nove texty ucitele (D26). cs = zdroj; nazev produktu „Doprava“ se nepreklada.
  // ponytail: ostatni ucitelske texty jsou zatim cesky natvrdo, presun sem je samostatny ukol.
  var T = {
    moment: { cs: 'Moment…', en: 'One moment…', es: 'Un momento…', sk: 'Moment…', de: 'Moment…' },
    looking: { cs: 'Hledám hodiny Dopravy.', en: 'Looking for Doprava lessons.', es: 'Buscando clases de Doprava.', sk: 'Hľadám hodiny Dopravy.', de: 'Ich suche Doprava-Stunden.' },
    netTitle: { cs: 'Chyba spojení', en: 'Connection error', es: 'Error de conexión', sk: 'Chyba spojenia', de: 'Verbindungsfehler' },
    netMsg: { cs: 'Nepodařilo se spojit se serverem.', en: 'Could not reach the server.', es: 'No se pudo conectar con el servidor.', sk: 'Nepodarilo sa spojiť so serverom.', de: 'Verbindung zum Server fehlgeschlagen.' },
    pickMsg: { cs: 'Vyber hodinu.', en: 'Choose a lesson.', es: 'Elige una clase.', sk: 'Vyber hodinu.', de: 'Wähle eine Stunde.' },
    playBtn: { cs: 'Hrát – {cls}', en: 'Play – {cls}', es: 'Jugar – {cls}', sk: 'Hrať – {cls}', de: 'Spielen – {cls}' },
    watchBtn: { cs: 'Dívat se – {cls}', en: 'Watch – {cls}', es: 'Mirar – {cls}', sk: 'Pozerať sa – {cls}', de: 'Zuschauen – {cls}' },
    noLessonTitle: { cs: 'Hodina Dopravy teď neběží.', en: 'No Doprava lesson is running right now.', es: 'Ahora no hay ninguna clase de Doprava en marcha.', sk: 'Hodina Dopravy teraz nebeží.', de: 'Gerade läuft keine Doprava-Stunde.' },
    waitTeacherAuto: { cs: 'Počkej, až ji učitel spustí – připojím tě sám.', en: 'Wait until your teacher starts it – I will connect you automatically.', es: 'Espera a que tu docente la inicie: te conecto automáticamente.', sk: 'Počkaj, kým ju učiteľ spustí – pripojím ťa sám.', de: 'Warte, bis deine Lehrkraft sie startet – ich verbinde dich automatisch.' },
    waitTeacher: { cs: 'Počkej, až ji učitel spustí.', en: 'Wait until your teacher starts it.', es: 'Espera a que tu docente la inicie.', sk: 'Počkaj, kým ju učiteľ spustí.', de: 'Warte, bis deine Lehrkraft sie startet.' },
    connTitle: { cs: 'Připojuji…', en: 'Connecting…', es: 'Conectando…', sk: 'Pripájam…', de: 'Verbinde…' },
    connMsg: { cs: 'Čekám, až server odpoví.', en: 'Waiting for the server to answer.', es: 'Esperando la respuesta del servidor.', sk: 'Čakám, kým server odpovie.', de: 'Ich warte auf die Antwort des Servers.' },
    notPilotTitle: { cs: 'Nejsi v pilotu Dopravy.', en: 'You are not in the Doprava pilot.', es: 'No estás en el piloto de Doprava.', sk: 'Nie si v pilote Dopravy.', de: 'Du bist nicht im Doprava-Pilotprojekt.' },
    notPilotMsg: { cs: 'Požádej učitele o přiřazení do hry.', en: 'Ask your teacher to add you to the game.', es: 'Pide a tu docente que te añada al juego.', sk: 'Požiadaj učiteľa o priradenie do hry.', de: 'Bitte deine Lehrkraft, dich ins Spiel aufzunehmen.' },
    noAccessTitle: { cs: 'Do této třídy nemáte přístup.', en: 'You do not have access to this class.', es: 'No tiene acceso a esta clase.', sk: 'Do tejto triedy nemáte prístup.', de: 'Sie haben keinen Zugriff auf diese Klasse.' },
    noAccessMsg: { cs: 'Vyberte jinou třídu.', en: 'Choose another class.', es: 'Elija otra clase.', sk: 'Vyberte inú triedu.', de: 'Wählen Sie eine andere Klasse.' },
    notFoundTitle: { cs: 'Třída nebo žák nenalezen.', en: 'Class or pupil not found.', es: 'No se encontró la clase o el alumno.', sk: 'Trieda alebo žiak sa nenašli.', de: 'Klasse oder Schüler nicht gefunden.' },
    notFoundMsg: { cs: 'Hodina možná právě skončila.', en: 'The lesson may have just ended.', es: 'Puede que la clase acabe de terminar.', sk: 'Hodina sa možno práve skončila.', de: 'Die Stunde ist vielleicht gerade zu Ende gegangen.' },
    cantPlayTitle: { cs: 'Hru teď nejde spustit.', en: 'The game cannot be started right now.', es: 'Ahora no se puede iniciar el juego.', sk: 'Hru teraz nemožno spustiť.', de: 'Das Spiel lässt sich gerade nicht starten.' },
    tryLater: { cs: 'Zkus to prosím za chvíli znovu.', en: 'Please try again in a moment.', es: 'Inténtalo de nuevo dentro de un momento.', sk: 'Skús to, prosím, o chvíľu znova.', de: 'Bitte versuche es gleich noch einmal.' },
    progress: { cs: '{n} s z obvyklých ~{m} s', en: '{n} s of the usual ~{m} s', es: '{n} s de los ~{m} s habituales', sk: '{n} s z obvyklých ~{m} s', de: '{n} s von üblichen ~{m} s' },
    worldOffTitle: { cs: 'Svět tvé třídy teď neběží.', en: "Your class's world is not running right now.", es: 'El mundo de tu clase no está en marcha ahora.', sk: 'Svet tvojej triedy teraz nebeží.', de: 'Die Welt deiner Klasse läuft gerade nicht.' },
    worldOffMsg: { cs: 'Zapni si ho – poběží 2 hodiny, pak se sám uloží a vypne.', en: 'Start it yourself – it runs for 2 hours, then saves and switches off on its own.', es: 'Enciéndelo tú: funciona 2 horas y luego se guarda y se apaga solo.', sk: 'Zapni si ho – pobeží 2 hodiny, potom sa sám uloží a vypne.', de: 'Schalte sie selbst ein – sie läuft 2 Stunden, speichert dann und schaltet sich von selbst aus.' },
    startBtn: { cs: 'Zapnout svět na 2 hodiny', en: 'Start the world for 2 hours', es: 'Encender el mundo 2 horas', sk: 'Zapnúť svet na 2 hodiny', de: 'Welt für 2 Stunden einschalten' },
    startBtnOwn: { cs: 'Zapnout svět své třídy', en: "Start my class's world", es: 'Encender el mundo de mi clase', sk: 'Zapnúť svet svojej triedy', de: 'Welt meiner Klasse einschalten' },
    bootTitle: { cs: 'Zapínám svět…', en: 'Starting the world…', es: 'Encendiendo el mundo…', sk: 'Zapínam svet…', de: 'Die Welt wird eingeschaltet…' },
    bootMsg: { cs: 'Načítá se uložený svět. Připojím tě, jakmile poběží.', en: 'Loading the saved world. I will connect you as soon as it runs.', es: 'Se está cargando el mundo guardado. Te conecto en cuanto funcione.', sk: 'Načítava sa uložený svet. Pripojím ťa, hneď ako pobeží.', de: 'Die gespeicherte Welt wird geladen. Ich verbinde dich, sobald sie läuft.' },
    savingTitle: { cs: 'Svět se právě ukládá.', en: 'The world is being saved right now.', es: 'El mundo se está guardando.', sk: 'Svet sa práve ukladá.', de: 'Die Welt wird gerade gespeichert.' },
    savingMsg: { cs: 'Za chvilku ho půjde zapnout znovu.', en: 'You can start it again in a moment.', es: 'Dentro de un momento podrás encenderlo otra vez.', sk: 'O chvíľu ho pôjde zapnúť znova.', de: 'Gleich kannst du sie wieder einschalten.' },
    failTitle: { cs: 'Svět teď nejde zapnout.', en: 'The world cannot be started right now.', es: 'Ahora no se puede encender el mundo.', sk: 'Svet sa teraz nedá zapnúť.', de: 'Die Welt lässt sich gerade nicht einschalten.' },
    retry: { cs: 'Zkusit znovu', en: 'Try again', es: 'Intentar de nuevo', sk: 'Skúsiť znova', de: 'Noch einmal versuchen' },
    blockTeacher: { cs: 'Teď ho může zapnout jen učitel. Až poběží, připojím tě sám.', en: 'Right now only your teacher can start it. I will connect you once it runs.', es: 'Ahora solo puede encenderlo tu docente. Te conecto en cuanto funcione.', sk: 'Teraz ho môže zapnúť iba učiteľ. Keď pobeží, pripojím ťa sám.', de: 'Im Moment kann nur deine Lehrkraft sie einschalten. Ich verbinde dich, sobald sie läuft.' },
    blockHours: { cs: 'Večer a v noci svět zapnout nejde. Zkus to přes den.', en: 'The world cannot be started in the evening or at night. Try during the day.', es: 'Por la tarde-noche y de noche no se puede encender el mundo. Inténtalo durante el día.', sk: 'Večer a v noci sa svet zapnúť nedá. Skús to cez deň.', de: 'Abends und nachts lässt sich die Welt nicht einschalten. Versuche es tagsüber.' },
    blockLimit: { cs: 'Dnes už třída svá zapnutí vyčerpala. Zkus to zítra.', en: "Your class has used up today's starts. Try again tomorrow.", es: 'Tu clase ya ha usado los encendidos de hoy. Inténtalo mañana.', sk: 'Dnes už trieda svoje zapnutia vyčerpala. Skús to zajtra.', de: 'Deine Klasse hat die Starts für heute aufgebraucht. Versuche es morgen.' },
    blockNoTeam: { cs: 'Nejsi v žádném týmu – požádej učitele o zařazení.', en: 'You are not in any team – ask your teacher to add you.', es: 'No estás en ningún equipo: pide a tu docente que te añada.', sk: 'Nie si v žiadnom tíme – požiadaj učiteľa o zaradenie.', de: 'Du bist in keinem Team – bitte deine Lehrkraft, dich einzuteilen.' },
    lockBtn: { cs: 'Zakázat žákům zapínání světa – {cls}', en: 'Stop pupils from starting the world – {cls}', es: 'Impedir que el alumnado encienda el mundo – {cls}', sk: 'Zakázať žiakom zapínanie sveta – {cls}', de: 'Schülern das Einschalten der Welt verbieten – {cls}' },
    unlockBtn: { cs: 'Povolit žákům zapínání světa – {cls}', en: 'Let pupils start the world – {cls}', es: 'Permitir que el alumnado encienda el mundo – {cls}', sk: 'Povoliť žiakom zapínanie sveta – {cls}', de: 'Schülern das Einschalten der Welt erlauben – {cls}' },
    stopLockBtn: { cs: 'Ukončit a zakázat žákům zapínání', en: 'End and stop pupils from starting it', es: 'Terminar e impedir que el alumnado lo encienda', sk: 'Ukončiť a zakázať žiakom zapínanie', de: 'Beenden und Schülern das Einschalten verbieten' },
    lockFail: { cs: 'Nastavení se nepodařilo změnit.', en: 'The setting could not be changed.', es: 'No se pudo cambiar el ajuste.', sk: 'Nastavenie sa nepodarilo zmeniť.', de: 'Die Einstellung konnte nicht geändert werden.' }
  };

  function t(klic, p) {
    return T[klic][LANG].replace(/\{(\w+)\}/g, function (_, k) { return p[k]; });
  }

  var idToken = null;
  var jeSuperadmin = false;
  var jeZak = false;
  var hraZaka = false; // hraje za svou firmu (role pupil), ne jako divak cizi tridy

  // ponytail: brana je jen na strane klienta. Samotna hra pro jednoho hrace je verejny GPL
  // software bez dat zaka. Tridni server pusti jen s listkem z penezenky (overuje ho gateway,
  // contract §6.3), takze zamek pro spolecnou hru je na serveru, ne tady.
  function odmitni(duvod) {
    titulekEl.textContent = 'Nejste přihlášeni';
    zpravaEl.textContent = 'Přihlaste se svým účtem EduCraft.';
    if (duvod) { chybaEl.textContent = duvod; chybaEl.hidden = false; }
    odkazEl.hidden = false;
  }

  function oznam(titulek, zprava) {
    titulekEl.textContent = titulek;
    zpravaEl.textContent = zprava;
  }

  // Jen cteni claimu pro rozhodnuti brany, podpis overuje API.
  function claimy(token) {
    try {
      var cast = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(decodeURIComponent(escape(atob(cast))));
    } catch (e) {
      return {};
    }
  }

  async function obnovToken() {
    var odpoved = await fetch(AUTH_BASE + '/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: '{}'
    });
    if (!odpoved.ok) {
      var e = new Error('refresh ' + odpoved.status);
      e.odhlasen = odpoved.status === 401; // session cookie chybi nebo vyprsela
      throw e;
    }
    var data = await odpoved.json();
    idToken = data.idToken || null;
    return idToken;
  }

  // Token v pameti; obnovit 10 minut pred expiraci (jako ensureFreshToken v ostatnich appkach).
  async function token() {
    var exp = idToken ? claimy(idToken).exp : 0;
    if (!idToken || !exp || exp * 1000 - Date.now() < 10 * 60 * 1000) await obnovToken();
    return idToken;
  }

  async function penezenka(metoda, cesta, telo) {
    var odpoved = await fetch(WALLET + cesta, {
      method: metoda,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await token()) },
      body: telo === undefined ? undefined : JSON.stringify(telo)
    });
    var json = await odpoved.json().catch(function () { return {}; });
    return { status: odpoved.status, data: json.data, error: json.error };
  }

  function spust(hash) {
    zastavPrubeh();
    zastavOdpocty();
    document.body.classList.add('hraje');
    hraEl.src = HRA + (hash || '');
  }

  // Spolecna hra: ramecek se pripoji na listek z hashe, dalsi listky dostava zpravou.
  // Jmeno hrace z listku (contract §3.2), jinak vychozi; prazdne jmeno hra odmitne.
  var obnova = null; // jedina smycka obnovy listku: jen ta od aktualni hry smi zaka vratit do brany
  function hrajSListkem(ziskejListek, prvni, jmeno) {
    // p=1: hra ukaze okno penezenky (vklad diamantu), jen zakovi ve vlastni tride (divak cizi tridy ne, D19).
    hraZaka = jeZak && prvni.role === 'pupil';
    spust('#w=' + encodeURIComponent(prvni.url) + '&n=' + encodeURIComponent(prvni.playerName || jmeno) + (hraZaka ? '&p=1' : ''));
    // Skryta zalozka listek nepotrebuje; 403/404/409 = hodina skoncila nebo pristup zmizel, dalsi pokusy jsou zbytecne.
    clearInterval(obnova);
    obnova = setInterval(async function () {
      if (document.hidden) return;
      try {
        var r = await ziskejListek();
        if (r.status === 200 && hraEl.contentWindow) {
          hraEl.contentWindow.postMessage({ t: 'edumise-ticket', url: r.data.url }, location.origin);
        } else if (r.status === 403 || r.status === 404 || r.status === 409) {
          clearInterval(obnova);
          // Zak se vrati do brany (svet se uklada, pak ho jde zapnout znovu); ucitel si stranku nacte sam.
          if (jeZak) { document.body.classList.remove('hraje'); hraEl.src = 'about:blank'; zak(); }
          else oznam('Hodina skončila.', 'Pro další hru načti stránku znovu.');
        }
      } catch (e) { /* dalsi pokus za 90 s */ }
    }, OBNOVA_LISTKU_MS);
  }

  // Penezenka ve hre (src/edu_wallet_gui.cpp, menu Finance): hra se pta postMessage, token zustava
  // v brane. Odpoved edumise-wallet = stav z GET /me + zprava pro zaka (contract §3.2).
  var CHYBY_PENEZENKY = {
    insufficient_funds: 'Nemáš dost diamantů.',
    no_company: 'Nejdřív si ve hře založ firmu.',
    game_closed: 'Hra je uzavřená.',
    game_resetting: 'Svět se právě resetuje.',
    wallet_not_found: 'Nejsi v pilotu Dopravy.',
    busy: 'Server je vytížený. Zkus to za chvíli.'
  };

  function textChyby(r, vychozi) {
    return CHYBY_PENEZENKY[r.error] || (r.status === 0 ? 'Nepodařilo se spojit se serverem.' : vychozi);
  }

  // zprava: text, nebo funkce (game z GET /me) → text. vklad = odpoved na vklad, jen ta ve hre vklad odemkne.
  async function posliStav(vklad, zprava) {
    var r = await penezenka('GET', '/me').catch(function () { return { status: 0 }; });
    var ok = r.status === 200 && !!r.data;
    if (typeof zprava === 'function') zprava = zprava(ok ? r.data.game : null);
    if (!hraEl.contentWindow) return;
    hraEl.contentWindow.postMessage({
      t: 'edumise-wallet',
      walletTenths: ok ? r.data.walletTenths : -1,
      hasCompany: ok && !!r.data.game && r.data.game.company !== null,
      deposit: vklad,
      message: zprava || (ok ? '' : textChyby(r, 'Peněženku se nepodařilo načíst.'))
    }, location.origin);
  }

  // Jeden requestId na jeden zamer (contract §2.3, jako vytvorZamer v EduMise): po chybe site nebo 5xx
  // zustava, takze opakovani tehoz vkladu ho neprovede dvakrat. Konecna je az odpoved 2xx/4xx.
  var zamerVkladu = null;
  var vkladBezi = false;

  async function vlozDiamanty(desetiny) {
    // Hra drzi vklad zamceny, dokud neprijde odpoved; tohle je pojistka proti druhemu soubeznemu.
    if (vkladBezi) return;
    vkladBezi = true;
    var r = { status: 0 };
    try {
      if (!zamerVkladu || zamerVkladu.amountTenths !== desetiny) zamerVkladu = { requestId: crypto.randomUUID(), amountTenths: desetiny };
      for (var pokus = 0; ; pokus++) {
        r = await penezenka('POST', '/me/deposits', zamerVkladu).catch(function () { return { status: 0 }; });
        if ((r.status !== 503 && r.status !== 0) || pokus >= 3) break;
        await new Promise(function (dal) { setTimeout(dal, 1000 + Math.random() * 2000); });
      }
      if (r.status !== 0 && r.status < 500) zamerVkladu = null;
    } finally {
      vkladBezi = false;
    }
    if (r.status !== 200) { await posliStav(true, textChyby(r, 'Vklad se nepodařil. Zkus to znovu.')); return; }
    var kc = (r.data.pounds * 41).toLocaleString('cs-CZ').replace(/\s/g, ' ');
    await posliStav(true, function (hra) {
      var bezi = hra && (hra.session === 'running' || hra.session === 'limit');
      return 'Vklad ' + kc + (bezi ? ' Kč odeslán, ve hře se objeví za chvilku.' : ' Kč čeká na hodinu.');
    });
  }

  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || e.source !== hraEl.contentWindow || !hraZaka) return;
    var d = e.data;
    if (d && d.t === 'edumise-wallet-get') posliStav(false, '');
    if (d && d.t === 'edumise-deposit' && Number.isInteger(d.amountTenths) && d.amountTenths > 0) vlozDiamanty(d.amountTenths);
  });

  // Deep link #s=<schoolId>&c=<classId>[&as=pupil&sid=<studentId>] (contract §6.4); jen UUID.
  function odkazZHashe() {
    var q = {};
    (location.hash || '').replace(/^#/, '').split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) {
        try { q[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1)); } catch (e) { /* vadne kodovani = jako bez parametru */ }
      }
    });
    var uuid = function (v) { return UUID.test(v || '') ? v : null; };
    return { s: uuid(q.s), c: uuid(q.c), sid: q.as === 'pupil' ? uuid(q.sid) : null };
  }

  function vycisti() {
    zastavOdpocty();
    tridyEl.replaceChildren();
    tridyEl.hidden = false;
  }

  function popisek(text) {
    var p = document.createElement('p');
    p.textContent = text;
    return p;
  }

  // Wallet hlasi running uz po hello serveru, load balancer ho ale zaradi az o ~10–20 s pozdeji (do te doby 503).
  // Sonda bez listku: otevreni = server je za balancerem (gateway pak zavre jako unauthorized); listek se nespotrebuje.
  // ponytail: max 60 s, pak se hra pusti stejne (horsi pripad = stara hlaska o timeoutu).
  async function serverOdpovida(url) {
    var konec = Date.now() + 60 * 1000;
    while (Date.now() < konec) {
      var ok = await new Promise(function (hotovo) {
        var ws;
        try { ws = new WebSocket(url.split('?')[0], 'binary'); } catch (e) { hotovo(true); return; }
        ws.onopen = function () { ws.close(); hotovo(true); };
        ws.onerror = function () { hotovo(false); };
      });
      if (ok) return;
      await new Promise(function (dal) { setTimeout(dal, 3000); });
    }
  }

  // Spolecny vstup: listek → hra; chyby cesky.
  // Zak ceka na ucitele: kazdych 10 s znovu, pripoji se sam, jakmile hodina bezi.
  function cekejNaHodinu(znovu) {
    zastavPrubeh();
    oznam(t('noLessonTitle'), t(znovu ? 'waitTeacherAuto' : 'waitTeacher'));
    if (znovu) poChvili(znovu);
  }

  // Skryta zalozka se penezenky nepta; casovac bezi dal, po navratu se dotaz do 10 s obnovi.
  function poChvili(akce) {
    setTimeout(function () { if (document.hidden) poChvili(akce); else akce(); }, CEKANI_ZAK_MS);
  }

  async function vstup(ziskejListek, jmeno, znovu) {
    var r;
    try {
      r = await ziskejListek();
    } catch (e) {
      r = { status: 0 };
    }
    if (r.status === 200) {
      if (!prubehEl) oznam(t('connTitle'), t('connMsg'));
      await serverOdpovida(r.data.url);
      hrajSListkem(ziskejListek, r.data, jmeno);
      return;
    }
    if (r.error === 'no_session') { cekejNaHodinu(znovu); return; }
    // Konecna chyba: ukazatel startu nesmi tikat dal a zak dostane cestu zpet do zak() (svet muze bezet).
    zastavPrubeh();
    if (r.status === 0) oznam(t('netTitle'), t('netMsg'));
    else if (r.error === 'wallet_not_found') oznam(t('notPilotTitle'), t('notPilotMsg'));
    else if (r.status === 403) oznam(t('noAccessTitle'), t('noAccessMsg'));
    else if (r.status === 404) oznam(t('notFoundTitle'), t('notFoundMsg'));
    else oznam(t('cantPlayTitle'), t('tryLater'));
    if (jeZak) { vycisti(); tridyEl.appendChild(tlacitko(t('retry'), function () { zak(); })); }
  }

  // Kolo dotazu zaka: kazde volani zak() a spustSvet() ho zvysi; odpoved nebo casovac starsiho kola se zahodi.
  var kolo = 0;
  var CEKANI_ZAK_MS = 10 * 1000;
  var cekaOd = 0; // kdy se objevil ukazatel startu (plati, dokud je videt)

  function zaChvili(k) {
    poChvili(function () { if (k === kolo) zak(true); });
  }

  // Bez deep linku se po no_session vraci do zak(): hodina skoncila, zak ma videt svet sve tridy.
  function zakVeTride(classId) {
    var k = kolo;
    return vstup(function () { return penezenka('POST', '/me/game-ticket', { classId: classId }); }, 'Hráč', function () {
      if (k !== kolo) return;
      if (odkazZHashe().c) zakVeTride(classId); else zak(true);
    });
  }

  function obrazovkaStartu() {
    oznam(t('bootTitle'), t('bootMsg'));
    if (!prubehEl) { ukazPrubeh(START_MS); cekaOd = Date.now(); }
  }

  function nejdeZapnout() {
    zastavPrubeh();
    oznam(t('failTitle'), t('tryLater'));
    vycisti();
    tridyEl.appendChild(tlacitko(t('retry'), function () { zak(); }));
  }

  var BLOKACE = { teacher: 'blockTeacher', hours: 'blockHours', limit: 'blockLimit', no_team: 'blockNoTeam' };

  // Svet vlastni tridy nebezi (D26): zak si ho zapne sam, pokud to penezenka nezakazuje (startBlocked).
  // Dotaz bezi dal, takze start ucitelem nebo spoluzakem zaka pripoji sam.
  function mujSvet(moje, k) {
    zastavPrubeh();
    var text = t(moje.startBlocked ? BLOKACE[moje.startBlocked] || 'blockTeacher' : 'worldOffMsg');
    // Beze zmeny neprekreslovat: tlacitko by kazdych 10 s ztratilo fokus.
    if (titulekEl.textContent !== t('worldOffTitle') || zpravaEl.textContent !== text) {
      oznam(t('worldOffTitle'), text);
      vycisti();
      if (!moje.startBlocked) tridyEl.appendChild(tlacitko(t('startBtn'), spustSvet));
    }
    zaChvili(k);
  }

  // POST /me/session {action:"start"}: trida jen z tokenu, vzdy 2 hodiny. Ukazatel hned (tlacitko zmizi, zadny dvojklik).
  // invalid_state = uz bezi nebo se jeste uklada, pupil_start_blocked = duvod prijde v ownClass; oboji doresi zak().
  async function spustSvet() {
    kolo++;
    obrazovkaStartu();
    var r = await penezenka('POST', '/me/session', { action: 'start', requestId: crypto.randomUUID() })
      .catch(function () { return { status: 0 }; });
    if (r.status === 200 || r.error === 'invalid_state' || r.error === 'pupil_start_blocked') zak(true);
    else nejdeZapnout();
  }

  // D19: zak hraje jen ve sve tride, ostatni bezici tridy skoly sleduje.
  // Jediny stavovy automat zaka; ownClass (svet vlastni tridy) stara penezenka nevraci → chovani jako driv.
  async function zak(tiche) {
    var k = ++kolo;
    if (!tiche) oznam(t('moment'), t('looking'));
    var odkaz = odkazZHashe();
    if (odkaz.c) { zakVeTride(odkaz.c); return; }
    var r = await penezenka('GET', '/me/sessions').catch(function (e) { return { status: e && e.odhlasen ? 401 : 0 }; });
    if (k !== kolo) return;
    // Prihlaseni vyprselo: dalsi dotazy by jen kazdych 10 s volaly /auth/refresh. Konec smycky, odkaz na prihlaseni.
    if (r.status === 401) { zastavPrubeh(); vycisti(); odmitni(null); return; }
    var vyprselo = prubehEl && Date.now() - cekaOd > CEKANI_MAX_MS;
    // Tichy dotaz selhal: obrazovka zustava, dalsi pokus za 10 s.
    if (tiche && r.status !== 200) { if (vyprselo) nejdeZapnout(); else zaChvili(k); return; }
    if (r.status === 0) { oznam(t('netTitle'), t('netMsg')); return; }
    var data = (r.status === 200 && r.data) || {};
    var hodiny = data.sessions || [];
    var moje = data.ownClass || null;
    var stav = moje && moje.session;
    if (stav === 'starting') {
      if (vyprselo) { nejdeZapnout(); return; }
      obrazovkaStartu();
      zaChvili(k);
      return;
    }
    if (!hodiny.length && stav === 'stopping') {
      zastavPrubeh();
      oznam(t('savingTitle'), t('savingMsg'));
      vycisti();
      zaChvili(k);
      return;
    }
    if (!hodiny.length && stav === 'stopped') { mujSvet(moje, k); return; }
    if (!hodiny.length) {
      tridyEl.replaceChildren();
      cekejNaHodinu(function () { if (k === kolo) zak(true); });
      return;
    }
    var vlastni = hodiny.filter(function (h) { return h.own; })[0];
    // Ukazatel startu = zak ceka na svuj svet: pripojit ho i kdyz bezi dalsi trida skoly (jinak by skoncil u vyberu).
    if (vlastni && (hodiny.length === 1 || prubehEl)) {
      // Tlacitko „Zapnout“ uz neni k nicemu; ukazatel startu zustava do pripojeni.
      if (!prubehEl) tridyEl.replaceChildren();
      zakVeTride(vlastni.classId);
      return;
    }
    zastavPrubeh();
    var uklada = stav === 'stopping';
    var titulek = uklada ? t('savingTitle') : 'Doprava';
    var text = t(uklada ? 'savingMsg' : 'pickMsg');
    // kolo++ pri vstupu do tridy: dotaz nize nesmi bezet pod hrou. Tlacitka se behem pripojovani vypnou (zadny druhy vstup).
    var volby = hodiny.map(function (h) {
      return [t(h.own ? 'playBtn' : 'watchBtn', { cls: h.className }), function () {
        kolo++;
        Array.prototype.forEach.call(tridyEl.children, function (b) { b.disabled = true; });
        zakVeTride(h.classId);
      }];
    });
    if (stav === 'stopped' && !moje.startBlocked) volby.unshift([t('startBtnOwn'), spustSvet]);
    var popisky = volby.map(function (v) { return v[0]; }).join('\n');
    var videt = Array.prototype.map.call(tridyEl.children, function (b) { return b.textContent; }).join('\n');
    // Beze zmeny neprekreslovat (fokus), stejne jako mujSvet.
    if (titulekEl.textContent !== titulek || zpravaEl.textContent !== text || videt !== popisky) {
      oznam(titulek, text);
      vycisti();
      volby.forEach(function (v) { tridyEl.appendChild(tlacitko(v[0], v[1])); });
    }
    // Vlastni svet nebezi, jina trida ano: ptat se dal, jinak by se po skonceni hodiny tlacitko „Zapnout“ uz neobjevilo.
    if (moje && BEZI.indexOf(stav) === -1) zaChvili(k);
  }

  function tlacitko(text, akce) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'tlacitko';
    b.textContent = text;
    b.addEventListener('click', akce);
    return b;
  }

  function tridniListek(schoolId, classId, studentId) {
    var telo = studentId ? { schoolId: schoolId, as: 'pupil', studentId: studentId } : { schoolId: schoolId };
    return vstup(function () {
      return penezenka('POST', '/classes/' + encodeURIComponent(classId) + '/game-ticket', telo);
    }, studentId ? 'Hráč' : 'Starosta');
  }

  // Superadmin: konkretni zapsany zak tridy (D22); vstoupi presne jako on.
  async function vyberZaka(h) {
    var r = await penezenka('GET', '/classes/' + encodeURIComponent(h.classId) + '?schoolId=' + encodeURIComponent(h.schoolId))
      .catch(function () { return { status: 0 }; });
    var zaci = (r.status === 200 && r.data.pupils) || [];
    oznam('Hrát za žáka – ' + h.className, zaci.length ? 'Vyber žáka.' : 'Ve třídě není žádný zapsaný žák.');
    vycisti();
    zaci.forEach(function (z) {
      tridyEl.appendChild(tlacitko(z.name, function () { tridniListek(h.schoolId, h.classId, z.studentId); }));
    });
  }

  var BEZI = ['running', 'limit'];
  var CEKANI_MS = 5 * 1000;
  // Nova mapa 4096 x 4096 se generuje nekolik minut (2026-10-17), proto 15 min.
  var CEKANI_MAX_MS = 15 * 60 * 1000;

  function chyba(text) {
    chybaEl.textContent = text;
    chybaEl.hidden = !text;
  }

  // Odhad startu serveru tridy (zmereno 2026-10-04, 2.A + 6 startu z ECS udalosti): bezny start ze savu
  // 45–60 s (task 19–37 s + ALB health), po resetu 160 s (archiv 22 s, restart tasku 80 s, nova mapa 30 s).
  // Bezny start ~START_MS, po resetu se navic
  // archivuje stary svet, task se restartuje (ALB draining 30 s + ECS) a generuje nova mapa ~RESET_MS.
  // ponytail: pevne konstanty; az bude vic startu, pocitat median z walletu.
  var START_MS = 55 * 1000;
  // 2026-10-17, mapa 4096 x 4096: archiv 30 s + restart tasku ~2 min + generovani < 30 s = ~3 min do prvniho joinu.
  var RESET_MS = 180 * 1000;
  var prubehEl = null;

  // Ukazatel podle casu: do odhadu linearne k 90 %, pak jen pomalu k 99 % (nikdy neskonci driv nez server).
  function ukazPrubeh(odhadMs) {
    zastavPrubeh();
    var start = Date.now();
    var box = document.createElement('div');
    box.className = 'prubeh';
    var bar = document.createElement('progress');
    bar.max = 100;
    var text = document.createElement('small');
    box.appendChild(bar);
    box.appendChild(text);
    tridyEl.replaceChildren(box);
    tridyEl.hidden = false;
    var tik = function () {
      var ms = Date.now() - start;
      bar.value = ms < odhadMs ? 90 * ms / odhadMs : 90 + 9 * (1 - Math.exp(-(ms - odhadMs) / odhadMs));
      text.textContent = t('progress', { n: Math.round(ms / 1000), m: Math.round(odhadMs / 1000) });
    };
    tik();
    prubehEl = { box: box, timer: setInterval(tik, 500) };
  }

  function zastavPrubeh() {
    if (!prubehEl) return;
    clearInterval(prubehEl.timer);
    prubehEl.box.remove();
    prubehEl = null;
  }

  // Pred spustenim ucitel vybere, jak dlouho server pobezi (wallet: minutes 15–240, strop 4 h od startu).
  var DELKY = [[45, '45 minut'], [90, '1,5 hodiny'], [120, '2 hodiny'], [180, '3 hodiny'], [240, '4 hodiny']];
  function delkaHry(h) {
    chyba('');
    oznam('Spustit hru – ' + h.className, 'Jak dlouho má server běžet? Pak se sám uloží a vypne.');
    vycisti();
    DELKY.forEach(function (d) {
      tridyEl.appendChild(tlacitko(d[1], function () { spustTridu(h, d[0]); }));
    });
    tridyEl.appendChild(tlacitko('Zpět', function () { skola(h.schoolId, h.zpet, h.skola); }));
  }

  // Spusteni hry tridy (contract §3.3: POST …/session {action:"start"}), pak cekani na running.
  async function spustTridu(h, minuty) {
    chyba('');
    oznam('Spouštím server třídy…', h.resetPending ? 'Vytváří se nový svět, chvíli to potrvá.' : 'Načítá se uložený svět.');
    ukazPrubeh(h.resetPending ? RESET_MS : START_MS);
    var cesta = '/classes/' + encodeURIComponent(h.classId);
    try {
      var r = await penezenka('POST', cesta + '/session', { schoolId: h.schoolId, requestId: crypto.randomUUID(), action: 'start', minutes: minuty });
      // invalid_state = uz se spousti (nekdo jiny klikl), staci cekat.
      if (r.status !== 200 && r.error !== 'invalid_state') {
        var duvod = r.error === 'game_server_not_provisioned' ? 'Server této třídy ještě není připravený.'
          : r.status === 403 ? 'Hru této třídy nemůžete spustit.' : 'Hru se nepodařilo spustit.';
        throw { duvod: duvod };
      }
      var konec = Date.now() + CEKANI_MAX_MS;
      for (;;) {
        await new Promise(function (ok) { setTimeout(ok, CEKANI_MS); });
        var s = await penezenka('GET', cesta + '?schoolId=' + encodeURIComponent(h.schoolId));
        var stav = s.status === 200 ? s.data.session : null;
        if (BEZI.indexOf(stav) !== -1) { tridniListek(h.schoolId, h.classId, null); return; }
        if (stav === 'stopped') throw { duvod: 'Server se nepodařilo spustit.' };
        if (Date.now() > konec) throw { duvod: 'Server se nespustil do 15 minut. Zkuste to prosím znovu.' };
      }
    } catch (e) {
      zastavPrubeh();
      vycisti();
      oznam('Hru teď nejde spustit.', 'Zkuste to prosím za chvíli znovu.');
      chyba((e && e.duvod) || 'Nepodařilo se spojit se serverem.');
      tridyEl.hidden = false;
      tridyEl.appendChild(tlacitko('Zpět', function () { chyba(''); skola(h.schoolId, h.zpet, h.skola); }));
    }
  }

  // Konec hodiny (contract §3.3: POST …/session {action:"stop"}): server ulozi svet a vypne se.
  function ukonciTridu(h) {
    var zpet = function () { chyba(''); skola(h.schoolId, h.zpet, h.skola); };
    oznam('Ukončit hru – ' + h.className + '?', 'Svět se uloží a server se vypne. Připojení žáci budou odpojeni.');
    vycisti();
    var posli = function (akce) {
      return penezenka('POST', '/classes/' + encodeURIComponent(h.classId) + '/session',
        { schoolId: h.schoolId, requestId: crypto.randomUUID(), action: akce }).catch(function () { return { status: 0 }; });
    };
    // zamknout = nejdriv zakazat zakum zapinani (action lock, D26), aby svet po hodine hned nezapli znovu.
    var ukonci = function (zamknout) {
      return async function () {
        vycisti();
        if (zamknout && (await posli('lock')).status !== 200) chyba(t('lockFail'));
        var r = await posli('stop');
        // invalid_state = uz se ukoncuje nebo nebezi.
        if (r.status === 200 || r.error === 'invalid_state') oznam('Hra se ukončuje.', 'Svět se ukládá, server se za chvíli vypne.');
        else chyba(r.status === 403 ? 'Hru této třídy nemůžete ukončit.' : 'Hru se nepodařilo ukončit.');
        tridyEl.appendChild(tlacitko('Zpět', zpet));
      };
    };
    tridyEl.appendChild(tlacitko('Ano, ukončit hru', ukonci(false)));
    if (h.pupilStart) tridyEl.appendChild(tlacitko(t('stopLockBtn'), ukonci(true)));
    tridyEl.appendChild(tlacitko('Zpět', zpet));
  }

  // Server tridy se sam vypne v stopDeadline (2 h od spusteni nebo posledniho prodlouzeni, nejdele 4 h od spusteni; wallet job).
  var odpocty = [];

  function zastavOdpocty() {
    odpocty.forEach(clearInterval);
    odpocty = [];
  }

  function hms(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    var dve = function (n) { return ('0' + n).slice(-2); };
    return Math.floor(s / 3600) + ':' + dve(Math.floor(s / 60) % 60) + ':' + dve(s % 60);
  }

  // serverNow = hodiny walletu; skolni PC muze mit hodiny posunute, pocitame zbytek od odpovedi.
  function odpocet(nazev, stopDeadline, serverNow) {
    var konec = Date.now() + Date.parse(stopDeadline) - (Date.parse(serverNow) || Date.now());
    var p = popisek('');
    var tik = function () {
      var zbyva = konec - Date.now();
      p.textContent = nazev + ': ' + (zbyva > 0 ? 'Server se vypne za ' + hms(zbyva) : 'Server se vypíná.');
    };
    tik();
    odpocty.push(setInterval(tik, 1000));
    return p;
  }

  // Prodlouzeni (action extend: vzdy na 2 h od ted) a pokracovani po limitu 18 mesicu (action resume).
  async function akceTridy(h, akce, chyby) {
    chyba('');
    var r = await penezenka('POST', '/classes/' + encodeURIComponent(h.classId) + '/session',
      { schoolId: h.schoolId, requestId: crypto.randomUUID(), action: akce }).catch(function () { return { status: 0 }; });
    await skola(h.schoolId, h.zpet, h.skola);
    if (r.status !== 200) chyba(r.status === 403 ? chyby.zakaz : r.error === 'invalid_state' ? chyby.stav : chyby.jine);
  }

  // Zamek zapinani zaky (D26, action lock/unlock), v kazdem stavu hry.
  function zamekZaku(h) {
    var nejde = t('lockFail');
    return tlacitko(t(h.pupilStart ? 'lockBtn' : 'unlockBtn', { cls: h.className }), function () {
      akceTridy(h, h.pupilStart ? 'lock' : 'unlock', { zakaz: nejde, stav: nejde, jine: nejde });
    });
  }

  // Reset sveta (POST …/reset): jen zastavena trida. Dva kroky; druhy chce opsat nazev tridy.
  function resetujSvet(h) {
    var zpet = function () { chyba(''); skola(h.schoolId, h.zpet, h.skola); };
    oznam('Resetovat svět – ' + h.className + '?', 'Starý svět se archivuje, firmy zmizí, žákům se vrátí vložené diamanty, '
      + 'týmy zůstanou. Nový svět se vytvoří při příštím spuštění.');
    vycisti();
    tridyEl.appendChild(tlacitko('Pokračovat', function () {
      oznam('Resetovat svět – ' + h.className, 'Pro potvrzení napište název třídy: ' + h.className);
      vycisti();
      var pole = document.createElement('input');
      pole.type = 'text';
      pole.placeholder = 'Název třídy';
      var potvrd = tlacitko('Resetovat svět', async function () {
        if (potvrd.disabled) return;
        vycisti();
        var r = await penezenka('POST', '/classes/' + encodeURIComponent(h.classId) + '/reset',
          { schoolId: h.schoolId, requestId: crypto.randomUUID() }).catch(function () { return { status: 0 }; });
        if (r.status === 200) oznam('Svět je resetován.', 'Nový svět se vytvoří při příštím spuštění hry.');
        else chyba(r.status === 403 ? 'Svět této třídy nemůžete resetovat.'
          : r.error === 'invalid_state' ? 'Nejdřív ukončete hru.' : 'Svět se nepodařilo resetovat.');
        tridyEl.appendChild(tlacitko('Zpět', zpet));
      });
      potvrd.disabled = true;
      pole.addEventListener('input', function () { potvrd.disabled = pole.value.trim() !== h.className; });
      tridyEl.appendChild(pole);
      tridyEl.appendChild(potvrd);
      tridyEl.appendChild(tlacitko('Zpět', zpet));
    }));
    tridyEl.appendChild(tlacitko('Zpět', zpet));
  }

  // Tymy tridy (D20, PUT …/slots nahrazuje cely seznam): kazdy zapsany zak prave jednou, 1–3 na tym,
  // cisla 1–15 (= max_companies). Stejna pravidla jako editor v EduMise (slotyZPrirazeni).
  var MAX_TYMU = 15;
  var MAX_V_TYMU = 3;

  async function tymy(h) {
    var zpet = function () { chyba(''); skola(h.schoolId, h.zpet, h.skola); };
    chyba('');
    oznam('Týmy – ' + h.className, 'Načítám žáky…');
    vycisti();
    var r = await penezenka('GET', '/classes/' + encodeURIComponent(h.classId) + '?schoolId=' + encodeURIComponent(h.schoolId))
      .catch(function () { return { status: 0 }; });
    if (r.status !== 200) {
      oznam('Týmy – ' + h.className, '');
      chyba(r.status === 403 ? 'Týmy této třídy nemůžete upravit.' : 'Žáky se nepodařilo načíst.');
      tridyEl.appendChild(tlacitko('Zpět', zpet));
      return;
    }
    var d = r.data;
    // Zaklad jsou slots (obsahuji i zaky mimo ucitelův seznam), pupils jen doplni ty bez tymu.
    var prirazeni = {};
    (d.slots || []).forEach(function (s) { (s.studentIds || []).forEach(function (id) { prirazeni[id] = String(s.slot); }); });
    var zaci = (d.pupils || []).slice().sort(function (a, b) { return (a.name || '').localeCompare(b.name || '', 'cs'); });
    zaci.forEach(function (z) { if (!(z.studentId in prirazeni)) prirazeni[z.studentId] = ''; });
    var skryti = Object.keys(prirazeni).length - zaci.length;
    var bezTymu = zaci.filter(function (z) { return !prirazeni[z.studentId]; }).length;

    oznam('Týmy – ' + h.className, 'Žáci se stejným číslem týmu (1–' + MAX_TYMU + ') hrají spolu jednu firmu, nejvýš '
      + MAX_V_TYMU + ' v týmu.' + (bezTymu ? ' Bez týmu: ' + bezTymu + ' – ti se můžou jen dívat.' : ''));
    vycisti();
    if (BEZI.indexOf(d.session) !== -1) tridyEl.appendChild(popisek('Hra běží: přesunutý žák se musí znovu připojit. Jeho vklady zůstávají u původní firmy.'));
    zaci.forEach(function (z) {
      var radek = document.createElement('label');
      radek.className = 'radek-tymu';
      var jmeno = document.createElement('span');
      jmeno.textContent = z.name || 'Žák';
      var pole = document.createElement('input');
      pole.type = 'number';
      pole.inputMode = 'numeric';
      pole.min = '1';
      pole.max = String(MAX_TYMU);
      pole.placeholder = '–';
      pole.value = prirazeni[z.studentId];
      pole.addEventListener('input', function () { prirazeni[z.studentId] = pole.value.trim(); });
      radek.appendChild(jmeno);
      radek.appendChild(pole);
      tridyEl.appendChild(radek);
    });
    (d.slots || []).filter(function (s) { return s.company !== null && !(s.studentIds || []).length; }).forEach(function (s) {
      tridyEl.appendChild(popisek('Tým ' + s.slot + ': ' + (s.companyName || 'firma bez jména') + ' (bez členů) – žák s tímto číslem firmu převezme.'));
    });
    if (skryti > 0) tridyEl.appendChild(popisek('Další žáci mimo váš seznam (' + skryti + ') zůstávají ve svých týmech.'));
    var requestId = crypto.randomUUID();
    var uloz = tlacitko('Uložit týmy', async function () {
      chyba('');
      var podleTymu = {};
      for (var id in prirazeni) {
        var n = Number(prirazeni[id]);
        if (!Number.isInteger(n) || n < 1 || n > MAX_TYMU) { chyba('Každý žák musí mít číslo týmu 1 až ' + MAX_TYMU + '.'); return; }
        (podleTymu[n] = podleTymu[n] || []).push(id);
      }
      for (var t in podleTymu) {
        if (podleTymu[t].length > MAX_V_TYMU) { chyba('V týmu ' + t + ' jsou víc než ' + MAX_V_TYMU + ' žáci.'); return; }
      }
      var slots = Object.keys(podleTymu).map(function (t) { return { slot: Number(t), studentIds: podleTymu[t].sort() }; });
      uloz.disabled = true;
      // Jeden requestId na zamer: opakovani po vypadku site se neprovede dvakrat (contract §2.3).
      var o = await penezenka('PUT', '/classes/' + encodeURIComponent(h.classId) + '/slots',
        { schoolId: h.schoolId, requestId: requestId, slots: slots }).catch(function () { return { status: 0 }; });
      uloz.disabled = false;
      if (o.status === 200) { await tymy(h); zpravaEl.textContent = 'Týmy uloženy.'; return; }
      if (o.status !== 0 && o.status < 500) requestId = crypto.randomUUID();
      chyba(o.status === 403 ? 'Týmy této třídy nemůžete upravit.'
        : o.error === 'game_resetting' ? 'Svět se právě resetuje, zkuste to za chvíli.'
        : o.error === 'invalid_state' ? 'Tým, jehož firma už skončila, nejde měnit.'
        : o.status === 400 ? 'Seznam žáků se mezitím změnil. Otevřete týmy znovu.'
        : 'Týmy se nepodařilo uložit.');
    });
    tridyEl.appendChild(uloz);
    tridyEl.appendChild(tlacitko('Zpět', zpet));
  }

  function nazevSkoly(s) {
    return s.name || 'Škola ' + s.schoolId.slice(0, 8);
  }

  // Tridy skoly z GET /classes; jen zapsane (gameKey). zpet = funkce zpet na vyber skol, nebo null.
  async function skola(schoolId, zpet, nazev) {
    oznam(nazev || 'Doprava', 'Hraj sám, nebo se připoj ke hře třídy.');
    vycisti();
    if (zpet) tridyEl.appendChild(tlacitko('Zpět na školy', zpet));
    tridyEl.appendChild(tlacitko('Hrát samostatně', function () { spust(); }));
    var r = await penezenka('GET', '/classes?schoolId=' + encodeURIComponent(schoolId)).catch(function () { return { status: 0 }; });
    if (r.status !== 200) { tridyEl.appendChild(popisek('Třídy se nepodařilo načíst.')); return; }
    var tridy = (r.data.classes || []).filter(function (t) { return t.gameKey; });
    if (!tridy.length) { tridyEl.appendChild(popisek('Žádná třída školy není zapsaná do Dopravy.')); return; }
    tridy.forEach(function (t) {
      var h = { schoolId: schoolId, classId: t.classId, className: t.className || 'Třída', zpet: zpet, skola: nazev, resetPending: !!t.resetPending, pupilStart: t.pupilStart };
      if (BEZI.indexOf(t.session) !== -1) {
        var role = t.canMayor ? 'Vstoupit jako starosta – ' : 'Sledovat – ';
        tridyEl.appendChild(tlacitko(role + h.className, function () { tridniListek(schoolId, t.classId, null); }));
        if (jeSuperadmin) tridyEl.appendChild(tlacitko('Hrát za žáka – ' + h.className, function () { vyberZaka(h); }));
        if (t.canManage) {
          if (t.stopDeadline) tridyEl.appendChild(odpocet(h.className, t.stopDeadline, r.data.serverNow));
          // Tvrdy strop 4 h od spusteni: dal prodlouzit nejde, pak se trida musi spustit znovu rucne.
          if (t.hardStopAt && t.stopDeadline === t.hardStopAt) tridyEl.appendChild(popisek(h.className + ': Server už nejde prodloužit (limit 4 hodiny). Pak ho spusťte znovu.'));
          else tridyEl.appendChild(tlacitko('Prodloužit na 2 hodiny – ' + h.className, function () {
            akceTridy(h, 'extend', { zakaz: 'Hru této třídy nemůžete prodloužit.', stav: 'Hra už neběží.', jine: 'Hru se nepodařilo prodloužit.' });
          }));
          if (t.session === 'limit') tridyEl.appendChild(tlacitko('Pokračovat ve hře – ' + h.className, function () {
            akceTridy(h, 'resume', { zakaz: 'Hru této třídy nemůžete pustit dál.', stav: 'Hra už nečeká na pokračování.', jine: 'Hru se nepodařilo pustit dál.' });
          }));
          tridyEl.appendChild(tlacitko('Ukončit hru – ' + h.className, function () { ukonciTridu(h); }));
          tridyEl.appendChild(tlacitko('Týmy – ' + h.className, function () { tymy(h); }));
        }
      } else if (t.session === 'starting' || t.session === 'stopping') {
        tridyEl.appendChild(popisek(h.className + (t.session === 'starting' ? ' – hra se spouští' : ' – hra se ukončuje')));
      } else if (t.canManage) {
        tridyEl.appendChild(tlacitko('Spustit hru – ' + h.className, function () { delkaHry(h); }));
        if (t.resetPending) tridyEl.appendChild(popisek(h.className + ' – nový svět čeká na spuštění'));
        else tridyEl.appendChild(tlacitko('Resetovat svět – ' + h.className, function () { resetujSvet(h); }));
        tridyEl.appendChild(tlacitko('Týmy – ' + h.className, function () { tymy(h); }));
      } else {
        tridyEl.appendChild(popisek(h.className + (t.resetPending ? ' – nový svět čeká na spuštění' : ' – hra neběží')));
      }
      // Stara penezenka pole pupilStart nevraci → zadne tlacitko.
      if (t.canManage && t.pupilStart !== undefined) tridyEl.appendChild(zamekZaku(h));
    });
  }

  async function ucitel(superadmin) {
    jeSuperadmin = superadmin;
    var odkaz = odkazZHashe();
    if (odkaz.s && odkaz.c) { tridniListek(odkaz.s, odkaz.c, odkaz.sid); return; }
    oznam('Moment…', 'Načítám školy.');
    // Skoly zna penezenka z identity (claim schools:<id> casto nese ICO, ne UUID skoly);
    // superadmin dostane i skoly z registru penezenky.
    var r = await penezenka('GET', '/my-schools').catch(function () { return { status: 0 }; });
    var skoly = r.status === 200 ? (r.data.schools || []) : [];
    if (skoly.length === 1) { skola(skoly[0].schoolId, null, nazevSkoly(skoly[0])); return; }
    if (!skoly.length) {
      oznam('Doprava', 'Hraj sám.');
      vycisti();
      tridyEl.appendChild(tlacitko('Hrát samostatně', function () { spust(); }));
      tridyEl.appendChild(popisek(r.status === 200 ? 'Nejste učitelem žádné školy v Dopravě.' : 'Školy se nepodařilo načíst.'));
      return;
    }
    skoly.sort(function (a, b) { return nazevSkoly(a).localeCompare(nazevSkoly(b), 'cs'); });
    (function vyber() {
      oznam('Doprava', 'Vyber školu.');
      vycisti();
      skoly.forEach(function (s) {
        tridyEl.appendChild(tlacitko(nazevSkoly(s), function () { skola(s.schoolId, vyber, nazevSkoly(s)); }));
      });
    })();
  }

  (async function start() {
    try {
      await obnovToken();
    } catch (e) {
      odmitni(null);
      return;
    }
    var c = claimy(idToken || '');
    if (c['custom:student_id']) { jeZak = true; zak(); return; }
    // Skupiny bez ohledu na velikost pismen, stejne jako penezenka (contract §1.2).
    var skupiny = (c['cognito:groups'] || []).map(function (g) { return String(g).toLowerCase(); });
    if (skupiny.some(function (g) { return UCITELSKE_SKUPINY.indexOf(g) !== -1; })) { ucitel(skupiny.indexOf('superadmin') !== -1); return; }
    odmitni('Tento účet nemá do hry přístup.');
    odkazEl.textContent = 'Přihlásit se jiným účtem';
  })();

  // Login portal po prihlaseni vrati na ?redirect= (povoleno *.educraft.cz).
  odkazEl.href = LOGIN + '?redirect=' + encodeURIComponent(location.origin + '/');
})();
