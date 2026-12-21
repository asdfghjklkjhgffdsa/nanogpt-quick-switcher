import { extension_settings, getContext } from '../../../extensions.js';
import { saveSettingsDebounced, eventSource, event_types } from '../../../../script.js';

const key = 'nanogpt_quick_switcher';
const validId = /^[a-zA-Z0-9_./:+-]+$/;
const urls = ['https://nano-gpt.com/api/v1/models', 'https://nano-gpt.com/api/subscription/v1/models'];
let catalog = new Map(), ready = false, controller, active, timer, panel, bar, menu, launcher;
let filter = 'all', settings, initTimer, retries = 0, destroyed = false;
const chatTypes = new Set(['normal', 'regenerate', 'swipe', 'continue', 'impersonate']);
const unsupported = id => /claude-(fable|opus-5|sonnet-5)/i.test(id);
function number(raw, max) {
    if (raw == null || String(raw).trim() === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(max, n)) * (max === 500 ? 1 : 100)) / (max === 500 ? 1 : 100) : null;
}
function initSettings() {
    const old = extension_settings[key] ?? {};
    const favorites = [];
    for (const f of Array.isArray(old.favorites) ? old.favorites : []) {
        const modelId = f?.modelId?.trim?.();
        if (!modelId || !validId.test(modelId) || favorites.some(x => x.modelId === modelId)) continue;
        favorites.push({modelId, alias: String(f.alias ?? ''), temp: number(f.temp, 2), p: number(f.p, 1), k: number(f.k, 500)});
    }
    settings = extension_settings[key] = {favorites, blockPaid: old.blockPaid === true};
}
function endpoint(o) {
    if (o?.chat_completion_source === 'nanogpt') return 'nanogpt';
    if (o?.chat_completion_source !== 'custom') return '';
    try {
        const url = new URL(o.custom_url);
        if (url.origin !== 'https://nano-gpt.com' || url.username || url.password || url.search || url.hash) return '';
        if (!/^\/api\/(subscription\/)?v1\/?$/.test(url.pathname)) return '';
        return url.origin + url.pathname.replace(/\/$/, '');
    } catch { return ''; }
}
function current() {
    const c = getContext(), o = c.chatCompletionSettings;
    const url = c.mainApi === 'openai' ? endpoint(o) : '';
    const id = url ? (url === 'nanogpt' ? o.nanogpt_model : o.custom_model) : '';
    return {url, id, o};
}
function matches(state) {
    return !!active && active.id === state.id && active.url === state.url;
}
// Only the outgoing request is modified. Never update presets, profiles or sampling sliders.
function applySampling(data) {
    if (!active || !data || !chatTypes.has(data.type) || data.model !== active.id || endpoint(data) !== active.url ||
        !matches(current()) || unsupported(data.model)) return;
    const fav = settings.favorites.find(f => f.modelId === data.model);
    if (!fav) return;
    // The server applies the user's Custom Include and Exclude settings last.
    if (Number.isFinite(fav.temp)) data.temperature = fav.temp;
    if (Number.isFinite(fav.p)) data.top_p = fav.p;
    if (fav.k > 0) data.top_k = fav.k;
    else if (fav.k === 0) delete data.top_k;
}
function notify(text) {
    if (menu?.open) {
        $('#ngqs-feedback').text(text);
        return;
    }
    clearTimeout(timer);
    $('#ngqs-toast').text(text).prop('hidden', false);
    timer = setTimeout(() => $('#ngqs-toast').prop('hidden', true), 3000);
}
function locked(id) {
    return settings.blockPaid && (!ready || !catalog.get(id)?.sub);
}
function params(f) {
    if (unsupported(f.modelId)) return '온도·P/K 미지원';
    return [f.temp != null ? 'T ' + f.temp : '', f.p != null ? 'P ' + f.p : '', f.k != null ? 'K ' + (f.k || '끔') : ''].filter(Boolean).join(' · ');
}
// The Custom model list only propagates changes from the select to the ID field.
let customObserver;
function alignCustomList() {
    const list = $('#model_custom_select');
    if (!list.length) return;
    const {url, id} = current();
    const custom = url && url !== 'nanogpt';
    const temp = list.find('option[data-ngqs-manual]');
    const exact = custom && id && list.find('option:not([data-ngqs-manual])')
        .toArray().some(option => option.value === id);
    const manual = custom && id && !exact && settings.favorites.some(f => f.modelId === id);
    if (!manual || temp.val() !== id) temp.remove();
    if (!custom) return;
    if (manual && !list.find('option[data-ngqs-manual]').length) {
        list.append($('<option>').attr({'data-ngqs-manual':'1',value:id}).text(id + ' (직접 입력)'));
    }
    const value = exact || manual ? id : '';
    if (list.val() !== value) list.val(value).trigger('change.select2');
}
function select(f) {
    const {url, o} = current();
    if (!url) return notify('NanoGPT Custom 주소 또는 NanoGPT 연결을 먼저 선택하세요.');
    if (locked(f.modelId)) return notify('구독 미확인 또는 유료 모델 선택이 차단됐습니다.');
    const native = url === 'nanogpt';
    if (native && settings.blockPaid && o.nanogpt_payg_override) return notify('NanoGPT 종량제 강제 설정이 켜져 있습니다.');
    const input = $(native ? '#model_nanogpt_select' : '#custom_model_id');
    if (!input.length || (native && !Array.from(input[0].options).some(opt => opt.value === f.modelId))) {
        return notify('현재 연결에서 모델을 찾을 수 없습니다.');
    }
    active = null;
    const list = $('#model_custom_select');
    if (native) {
        input.val(f.modelId).trigger('change');
    } else {
        const listed = list.find('option:not([data-ngqs-manual])').toArray()
            .some(option => option.value === f.modelId);
        if (listed) list.val(f.modelId).trigger('change');
        if (!listed || input.val() !== f.modelId || current().id !== f.modelId) {
            input.val(f.modelId).trigger('input');
        }
        alignCustomList();
    }
    const state = current();
    if (state.url !== url || state.id !== f.modelId || input.val() !== f.modelId ||
        (!native && list.length && list.val() !== f.modelId)) return notify('모델 적용을 확인하지 못했습니다.');
    if (!unsupported(f.modelId)) active = {id: state.id, url};
    sync();
    if (menu?.open) menu.close();
    notify([f.alias || f.modelId, params(f) || '온도·P/K 기본값'].join(' · '));
}
function button(text, action) {
    return $('<button>', {type:'button'}).text(text).on('click', action);
}
function sync() {
    if (!bar || !panel) return;
    const state = current();
    if (!matches(state)) active = null;
    $('#ngqs-current').text(state.id && locked(state.id) ? '현재 모델은 필터로 숨겨져 있습니다' : state.id || (state.url ? '선택된 모델 없음' : 'NanoGPT 연결을 확인하세요'));
    bar.find('.ngqs-pill').each(function () {
        const selected = this.dataset.id === state.id;
        $(this).toggleClass('ngqs-current', selected).attr('aria-pressed', String(selected));
        const label = $(this).find('small:not(.ngqs-kind)');
        label.toggle(selected && (!!active || unsupported(state.id)) && !!label.text());
    });
    updateDefaults();
}
function reset() { active = null; sync(); }
function visibleFavorites() {
    return settings.favorites.filter(f => !locked(f.modelId));
}
function renderBar() {
    const pos = bar.scrollTop();
    bar.empty();
    const visible = visibleFavorites();
    if (!visible.length) {
        if (settings.blockPaid && !ready) {
            bar.append($('<span class="ngqs-empty">').text(controller ? '구독 목록 확인 중…' : '구독 목록을 확인할 수 없습니다.'));
        }
        bar.append(button('＋ 모델 검색 및 추가', () => showPage(true)));
    }
    for (const f of visible) {
        const pill = button('', () => select(f)).addClass('ngqs-pill')
            .attr({'data-id':f.modelId, title:[f.modelId,params(f)].join(' ')});
        const customAlias = f.alias && f.alias !== f.modelId.split('/').pop() && f.alias !== f.modelId;
        const name = $('<span class="ngqs-name">').text(customAlias ? f.alias : f.modelId);
        const right = $('<span class="ngqs-meta">').append(badge(f.modelId).addClass('ngqs-kind'));
        if (params(f)) right.append($('<small>').text(params(f)));
        pill.append($('<i class="fa-solid fa-check" aria-hidden="true"></i>'), name, right);
        bar.append(pill);
    }
    sync();
    bar.scrollTop(pos);
}
function badge(id) {
    const kind = !ready || !catalog.has(id) ? 'unknown' : catalog.get(id).sub ? 'sub' : 'paid';
    return $('<small>').addClass('ngqs-badge ngqs-' + kind).text({unknown:'미확인', sub:'구독', paid:'유료'}[kind]);
}
function toggle(id) {
    const i = settings.favorites.findIndex(f => f.modelId === id);
    if (i >= 0) {
        settings.favorites.splice(i, 1);
        if (active?.id === id) active = null;
    } else {
        if (locked(id) || !validId.test(id) || !catalog.has(id)) return;
        settings.favorites.push({modelId:id, alias:id.split('/').pop(), temp:null, p:null, k:null});
    }
    saveSettingsDebounced();
    renderFavorites(); renderBar(); search();
}
function updateDefaults() {
    if (!panel) return;
    const o = getContext().chatCompletionSettings;
    for (const [field, value] of [['temp', o?.temp_openai], ['p', o?.top_p_openai]]) {
        const hint = Number.isFinite(value) ? String(value) : '기본';
        panel.find('.ngqs-' + field).attr({placeholder: hint, title: '실리 기본값 ' + hint});
    }
}
function renderFavorites() {
    const list = panel.find('.ngqs-favorites').empty();
    const advanced = panel.find('.ngqs-advanced').attr('aria-pressed') === 'true';
    for (const f of visibleFavorites()) {
        const row = $('<div class="ngqs-row">').attr('data-id', f.modelId);
        const header = $('<div class="ngqs-line">').append(badge(f.modelId), $('<span>').text(f.modelId).attr('title',f.modelId),
            button('삭제', () => toggle(f.modelId)));
        const inputs = $('<div class="ngqs-fields">');
        const measure = $('<span class="ngqs-alias-size" aria-hidden="true">').text(f.alias || '표시명');
        const alias = $('<input type="text" placeholder="표시명" aria-label="표시명">').val(f.alias).on('input', function () {
            measure.text(this.value || this.placeholder);
            f.alias = this.value.trim(); saveSettingsDebounced(); renderBar();
        });
        inputs.append($('<label>').text('별명').append(
            $('<span class="ngqs-alias-box">').append(measure, alias)
        ));
        for (const [field, label, max] of [['temp','온도',2], ['p','Top P',1], ['k','Top K',500]]) {
            const input = $('<input type="number" min="0" placeholder="기본">').attr({max,step:max === 500 ? 1 : 0.01, inputmode:max === 500 ? 'numeric' : 'decimal'})
                .addClass('ngqs-' + field).val(f[field] ?? '').prop('disabled', unsupported(f.modelId)).on('change', function () {
                    f[field] = number(this.value,max);
                    this.value = f[field] ?? '';
                    saveSettingsDebounced(); renderBar();
                });
            const control = $('<label>').text(label).append(input);
            if (field === 'k') control.addClass('ngqs-k-control').prop('hidden', !advanced);
            inputs.append(control);
        }
        list.append(row.append(header,inputs));
    }
    updateDefaults();
}
function search() {
    const list = panel.find('.ngqs-results').empty();
    const q = panel.find('.ngqs-query').val().trim().toLowerCase();
    if (!q) return;
    if (!ready) { list.text(controller ? '목록을 불러오는 중입니다.' : '목록을 새로고침하세요.'); return; }
    let count = 0;
    for (const [id,m] of catalog) {
        if (locked(id)) continue;
        if (filter !== 'all' && (filter === 'sub') !== m.sub) continue;
        if (!(id+' '+m.name).toLowerCase().includes(q)) continue;
        if (++count > 80) { list.append($('<small>').text('80개까지 표시합니다. 검색어를 더 입력하세요.')); break; }
        const fav = settings.favorites.some(f => f.modelId === id);
        const star = button(fav ? '★' : '☆', () => toggle(id)).prop('disabled', !fav && locked(id)).attr('aria-label',fav?'즐겨찾기 해제':'즐겨찾기 추가');
        list.append($('<div class="ngqs-line">').append(badge(id), $('<span>').text(id).attr('title',id),star));
    }
    if (!count) list.text('검색 결과가 없습니다.');
}
function refreshUI() {
    if (settings.blockPaid) {
        filter = 'sub';
        panel.find('select').val(filter).prop('hidden',true);
        renderFavorites();
    } else panel.find('.ngqs-row').each(function () { $(this).find('.ngqs-badge').replaceWith(badge(this.dataset.id)); });
    renderBar(); search();
}
async function refresh() {
    if (controller) return;
    const ctl = controller = new AbortController();
    const timeout = setTimeout(() => ctl.abort(),15000);
    ready = false;
    const status = panel.find('.ngqs-status').text('불러오는 중…');
    const btn = panel.find('.ngqs-fetch').prop('disabled',true);
    refreshUI();
    try {
        const lists = await Promise.all(urls.map(async url => {
            const response = await fetch(url,{signal:ctl.signal, credentials:'omit',cache:'no-store'});
            if (!response.ok) throw Error('HTTP ' + response.status);
            const json = await response.json();
            const items = Array.isArray(json?.data) && json.data.filter(m => typeof m?.id === 'string' && validId.test(m.id));
            if (!items?.length) throw Error('목록 형식 오류');
            return items;
        }));
        if (controller !== ctl) return;
        const next = new Map();
        lists.forEach((list,i) => list.forEach(m => next.set(m.id,{name:m.name || m.id,sub:i === 1})));
        catalog = new Map([...next].sort(([a],[b]) => a.localeCompare(b)));
        ready = true;
        status.text('전체 ' + catalog.size + ' · 구독 ' + [...catalog.values()].filter(m=>m.sub).length);
    } catch (err) {
        ctl.abort();
        if (controller !== ctl) return;
        catalog.clear();
        status.text('갱신 실패 · ' + (err.name === 'AbortError' ? '시간 초과' : err.message));
    } finally {
        clearTimeout(timeout);
        if (controller === ctl) { controller = null; btn.prop('disabled',false); refreshUI(); }
    }
}
const events = [
    [event_types.CHAT_COMPLETION_SETTINGS_READY, applySampling],
    [event_types.OAI_PRESET_CHANGED_BEFORE, reset],
    [event_types.OAI_PRESET_CHANGED_AFTER, reset],
    [event_types.CONNECTION_PROFILE_LOADED, reset],
    [event_types.SETTINGS_UPDATED, sync],
    [event_types.CHAT_CHANGED, sync],
];
export function destroyUI() {
    destroyed = true;
    customObserver?.disconnect();
    $('#model_custom_select option[data-ngqs-manual]').remove();
    clearTimeout(initTimer);
    eventSource.removeListener(event_types.APP_READY, init);
    active = null;
    catalog.clear();
    ready = false;
    panel = bar = null;
    clearTimeout(timer);
    controller?.abort(); controller = null;
    for (const [ev,fn] of events) if (ev) eventSource.removeListener(ev,fn);
    $(document).off('.ngqs');
    if (menu?.open) menu.close();
    $('#ngqs-dialog,#ngqs-launch,#ngqs-drawer,#ngqs-toast').remove();
    menu = launcher = null;
}
function showPage(edit) {
    if (edit) updateDefaults();
    $('#ngqs-feedback').empty();
    $('#ngqs-edit').attr('aria-pressed', String(edit)).text(edit ? '목록으로' : '모델 관리');
    bar.prop('hidden', edit);
    $('#ngqs-editor').prop('hidden', !edit).scrollTop(0);
}
function installMenu() {
    menu = $(`<dialog id="ngqs-dialog" aria-labelledby="ngqs-title">
        <div class="ngqs-sheet">
            <div class="ngqs-head">
                <strong id="ngqs-title"><i class="fa-solid fa-layer-group" aria-hidden="true"></i>NanoGPT</strong>
                <button type="button" id="ngqs-edit">모델 관리</button>
                <button type="button" id="ngqs-close" aria-label="닫기" autofocus>×</button>
            </div>
            <div id="ngqs-current"></div>
            <div id="ngqs-feedback" role="status"></div>
            <div id="ngqs-bar"></div>
            <div id="ngqs-editor" hidden></div>
        </div>
    </dialog>`).appendTo('body')[0];
    bar = $('#ngqs-bar');
    launcher = button('', () => {
        if (menu.open) return;
        panel.appendTo('#ngqs-editor');
        showPage(!settings.favorites.length);
        sync();
        menu.showModal();
        launcher.attr('aria-expanded','true');
    }).attr({id:'ngqs-launch',title:'NanoGPT 모델 전환','aria-label':'NanoGPT 모델 전환',
        'aria-haspopup':'dialog','aria-controls':'ngqs-dialog','aria-expanded':'false'})
        .append('<i class="fa-solid fa-layer-group" aria-hidden="true"></i>').appendTo('#leftSendForm');
    $('#ngqs-edit').on('click', () => showPage(!bar.prop('hidden')));
    $('#ngqs-close').on('click', () => menu.close());
    let outside = false;
    menu.addEventListener('pointerdown', e => { outside = e.target === menu; });
    menu.addEventListener('click', e => {
        if (outside && e.target === menu) menu.close();
        outside = false;
    });
    menu.addEventListener('close', () => {
        if (destroyed || menu.open) return;
        panel.appendTo('#ngqs-drawer .inline-drawer-content');
        launcher.attr('aria-expanded','false');
    });
}
function init() {
    if (destroyed) return;
    clearTimeout(initTimer);
    if (bar || $('#ngqs-drawer').length) return;
    if (!$('#leftSendForm').length || !$('#extensions_settings').length) {
        if (retries++ < 10) initTimer = setTimeout(init, 300);
        return;
    }
    initSettings();
    panel = $(`<div id="ngqs-drawer" class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>NanoGPT Quick Switcher</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content"><div id="ngqs-panel">
            <div class="ngqs-line">
                <select aria-label="목록 구분"><option value="all">전체</option><option value="sub">구독만</option><option value="paid">유료만</option></select>
                <input type="search" class="ngqs-query" placeholder="모델 검색 후 ☆로 추가" aria-label="모델 검색">
                <button type="button" class="ngqs-fetch" aria-label="목록 새로고침" title="목록 새로고침"><i class="fa-solid fa-rotate" aria-hidden="true"></i></button>
            </div>
            <div class="ngqs-line ngqs-options">
                <label><input type="checkbox" class="ngqs-block"> 유료·미확인 모델 숨기기</label>
                <small class="ngqs-status" role="status"></small>
            </div>
            <div class="ngqs-results"></div>
            <div class="ngqs-line ngqs-section"><b>즐겨찾기</b>
                <button type="button" class="ngqs-advanced" aria-pressed="false" title="Top K 표시">고급 설정</button>
            </div>
            <small class="ngqs-hint">흐린 숫자는 현재 실리 기본값입니다.</small>
            <div class="ngqs-favorites"></div>
            <details><summary>적용 방식과 과금 안내</summary>
                <p>프리셋 화면에는 기본값이 표시됩니다. 확장에서 모델을 선택하면 입력한 온도·Top P·Top K가 이 탭의 일반 채팅 요청에 적용됩니다.</p>
                <p>빈칸은 기본값 유지입니다. Top K에 0을 입력하면 요청에서 해당 항목을 생략합니다. Custom 본문 포함·제외 설정이 우선 적용됩니다.</p>
                <p>새로고침하거나 프리셋·연결을 바꾸면 적용이 해제됩니다. 구독 표시는 공개 목록 기준이며, 실제 과금은 계정과 연결 설정에 따릅니다.</p>
            </details>
        </div></div>
    </div>`).appendTo('#extensions_settings').find('#ngqs-panel');
    installMenu();
    $('<div id="ngqs-toast" role="status" hidden></div>').appendTo('body');
    panel.find('.ngqs-fetch').on('click',refresh);
    panel.find('.ngqs-advanced').on('click', function () {
        const open = $(this).attr('aria-pressed') !== 'true';
        $(this).attr('aria-pressed', String(open));
        panel.find('.ngqs-k-control').prop('hidden', !open);
    });
    $(document).on('input.ngqs change.ngqs', '#temp_openai,#top_p_openai', updateDefaults);
    panel.find('.ngqs-block').prop('checked',settings.blockPaid).on('change',function () {
        settings.blockPaid = this.checked;
        if (!settings.blockPaid) {
            filter = 'all';
            panel.find('select').val(filter).prop('hidden',false);
            renderFavorites();
        }
        saveSettingsDebounced(); refreshUI();
    });
    panel.find('select').on('change',function () { filter = this.value; search(); });
    panel.find('.ngqs-query').on('input',search);
    $(document).on('input.ngqs change.ngqs','#custom_model_id,#model_nanogpt_select,#custom_api_url_text,#chat_completion_source,#main_api',sync);
    for (const [ev,fn] of events) if (ev) eventSource.on(ev,fn);
    const list = $('#model_custom_select')[0];
    if (list) {
        customObserver = new MutationObserver(alignCustomList);
        customObserver.observe(list, {childList:true});
        $(document).on('input.ngqs change.ngqs', '#custom_model_id,#custom_api_url_text,#chat_completion_source,#main_api', alignCustomList);
        alignCustomList();
    }
    renderFavorites(); refresh();
}
eventSource.on(event_types.APP_READY, init);
jQuery(init);

