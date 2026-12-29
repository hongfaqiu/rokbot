export const ADMIN_UI_CORE_CONTROLS_JS = `
  /* ==================== CUSTOM CONTROLS ==================== */
  var CHECK_SVG = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="2.2 6.2 4.8 8.8 9.8 3.2"/></svg>';
  var CHEV_SVG = '<svg class="rok-select-chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 6 8 10 12 6"/></svg>';
  var activeCustomSelectCleanup = null;

  function closeAllCustomSelects() {
    if (activeCustomSelectCleanup) {
      var fn = activeCustomSelectCleanup;
      activeCustomSelectCleanup = null;
      fn();
    }
  }

  function syncCustomSelect(sel) {
    if (!sel) return;
    if (typeof sel._rokSyncLabel === 'function') {
      sel._rokSyncLabel();
      return;
    }
    var wrap = sel.parentNode;
    if (!wrap) return;
    var labelSpan = wrap.querySelector ? wrap.querySelector('.rok-select-label') : null;
    if (labelSpan && sel.options) {
      var opt = sel.options[sel.selectedIndex];
      labelSpan.textContent = opt ? opt.textContent : '';
    }
    var btn = wrap.querySelector ? wrap.querySelector('.rok-select-btn') : null;
    if (btn) btn.disabled = Boolean(sel.disabled);
  }
  window.__rokSyncSelect = syncCustomSelect;

  function enhanceCustomSelects(container) {
    var scope = container || document;
    var selects = scope.querySelectorAll('select.select:not([data-rok-enhanced])');
    for (var i = 0; i < selects.length; i++) {
      (function (sel) {
        sel.setAttribute('data-rok-enhanced', '1');
        var isPill = sel.getAttribute('data-select-pill') === '1' || (sel.style.borderRadius && sel.style.borderRadius.indexOf('999') !== -1);
        var isCompact = sel.getAttribute('data-select-compact') === '1';
        var wrap = document.createElement('div');
        wrap.className = 'rok-select' + (isPill ? ' rok-select-pill' : '') + (isCompact ? ' rok-select-compact' : '');
        if (sel.getAttribute('data-select-muted') === '1') {
          wrap.classList.add('is-inherit-muted');
        }
        var layoutProps = ['flex', 'width', 'minWidth', 'maxWidth'];
        for (var p = 0; p < layoutProps.length; p++) {
          var prop = layoutProps[p];
          if (sel.style[prop]) {
            wrap.style[prop] = sel.style[prop];
            sel.style[prop] = '';
          }
        }
        if (sel.parentNode) {
          sel.parentNode.insertBefore(wrap, sel);
        }
        wrap.appendChild(sel);
        sel.classList.add('rok-select-native');
        sel.setAttribute('tabindex', '-1');
        sel.setAttribute('aria-hidden', 'true');

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rok-select-btn';
        btn.setAttribute('aria-haspopup', 'listbox');
        btn.setAttribute('aria-expanded', 'false');
        if (sel.disabled) btn.disabled = true;

        var labelSpan = document.createElement('span');
        labelSpan.className = 'rok-select-label';
        btn.appendChild(labelSpan);
        btn.insertAdjacentHTML('beforeend', CHEV_SVG);
        wrap.appendChild(btn);

        var syncLabel = function () {
          var opt = sel.options[sel.selectedIndex];
          labelSpan.textContent = opt ? opt.textContent : '';
          btn.disabled = Boolean(sel.disabled);
        };
        sel._rokSyncLabel = syncLabel;
        syncLabel();
        sel.addEventListener('change', syncLabel);

        var openMenu = function () {
          if (sel.disabled) return;
          var alreadyOpen = btn.getAttribute('aria-expanded') === 'true';
          closeAllCustomSelects();
          if (alreadyOpen) return;

          var isMobile = (typeof window !== 'undefined' ? (window.innerWidth || 1024) : 1024) <= 640;
          var rect = btn.getBoundingClientRect();
          var menu = document.createElement('div');
          menu.className = 'rok-select-menu' + (isMobile ? ' is-mobile-sheet' : '');
          menu.setAttribute('role', 'listbox');
          var minW = Math.max(150, Math.round(rect.width));
          if (!isMobile) {
            menu.style.minWidth = minW + 'px';
            menu.style.maxWidth = Math.min(340, window.innerWidth - 16) + 'px';
          } else {
            var sheetHandle = document.createElement('div');
            sheetHandle.className = 'mp-sheet-handle';
            menu.appendChild(sheetHandle);
          }

          var totalOpts = sel.options.length;
          var searchInput = null;
          if (totalOpts >= 10) {
            searchInput = document.createElement('input');
            searchInput.type = 'text';
            searchInput.className = 'rok-select-search';
            searchInput.placeholder = t('搜索选项...', 'Search...');
            menu.appendChild(searchInput);
          }

          var listEl = document.createElement('div');
          listEl.className = 'rok-select-list';
          menu.appendChild(listEl);

          var activeIdx = -1;
          var visibleBtns = [];

          var renderOpts = function (filter) {
            var q = String(filter || '').trim().toLowerCase();
            listEl.innerHTML = '';
            visibleBtns = [];
            activeIdx = -1;
            var curVal = sel.value;
            for (var k = 0; k < sel.options.length; k++) {
              (function (opt) {
                var txt = String(opt.textContent || '');
                if (q && txt.toLowerCase().indexOf(q) === -1 && String(opt.value || '').toLowerCase().indexOf(q) === -1) {
                  return;
                }
                var isSel = opt.value === curVal;
                var optBtn = document.createElement('button');
                optBtn.type = 'button';
                optBtn.className = 'rok-select-option' + (isSel ? ' is-selected' : '');
                optBtn.setAttribute('role', 'option');
                optBtn.setAttribute('aria-selected', isSel ? 'true' : 'false');
                if (opt.disabled) optBtn.disabled = true;

                var lbl = document.createElement('span');
                lbl.className = 'rok-select-option-label';
                lbl.textContent = txt;
                optBtn.appendChild(lbl);
                if (isSel) {
                  var chk = document.createElement('span');
                  chk.className = 'rok-select-check';
                  chk.innerHTML = CHECK_SVG;
                  optBtn.appendChild(chk);
                }
                optBtn.onclick = function (ev) {
                  ev.stopPropagation();
                  var changed = sel.value !== opt.value;
                  sel.value = opt.value;
                  syncLabel();
                  closeAllCustomSelects();
                  if (changed) {
                    sel.dispatchEvent(new Event('change', { bubbles: true }));
                  }
                  btn.focus();
                };
                listEl.appendChild(optBtn);
                if (isSel) activeIdx = visibleBtns.length;
                visibleBtns.push(optBtn);
              })(sel.options[k]);
            }
            if (visibleBtns.length === 0) {
              var empty = document.createElement('div');
              empty.className = 'rok-select-empty';
              empty.textContent = t('无匹配项', 'No matches');
              listEl.appendChild(empty);
            }
          };

          renderOpts('');
          var selectBackdrop = null;
          if (isMobile) {
            selectBackdrop = document.createElement('div');
            selectBackdrop.className = 'rok-select-backdrop';
            selectBackdrop.appendChild(menu);
            document.body.appendChild(selectBackdrop);
            acquireBodyScrollLock();
            var downOnSelBd = false;
            selectBackdrop.onmousedown = function (ev) {
              downOnSelBd = Boolean(ev && ev.target === selectBackdrop);
            };
            selectBackdrop.ontouchstart = function (ev) {
              downOnSelBd = Boolean(ev && ev.target === selectBackdrop);
            };
            selectBackdrop.onclick = function (ev) {
              if (ev && ev.target === selectBackdrop && (downOnSelBd || ev.detail === 0)) {
                closeAllCustomSelects();
              }
              downOnSelBd = false;
            };
          } else {
            document.body.appendChild(menu);
          }
          btn.setAttribute('aria-expanded', 'true');

          var positionMenu = function () {
            if (isMobile) return;
            var r = btn.getBoundingClientRect();
            var spaceBelow = window.innerHeight - r.bottom - 10;
            var spaceAbove = r.top - 10;
            var menuH = Math.min(310, menu.offsetHeight || 240);
            var menuW = Math.max(minW, menu.offsetWidth || minW);
            var left = r.left;
            if (left + menuW > window.innerWidth - 8) {
              left = Math.max(8, r.right - menuW);
            }
            menu.style.left = Math.round(left) + 'px';
            if (spaceBelow < Math.min(240, menuH) && spaceAbove > spaceBelow) {
              menu.style.top = 'auto';
              menu.style.bottom = Math.round(window.innerHeight - r.top + 6) + 'px';
              listEl.style.maxHeight = Math.max(120, Math.min(260, spaceAbove - 52)) + 'px';
            } else {
              menu.style.bottom = 'auto';
              menu.style.top = Math.round(r.bottom + 6) + 'px';
              listEl.style.maxHeight = Math.max(120, Math.min(260, spaceBelow - 52)) + 'px';
            }
          };
          positionMenu();

          var selectedEl = listEl.querySelector('.is-selected');
          if (selectedEl && typeof selectedEl.scrollIntoView === 'function') {
            selectedEl.scrollIntoView({ block: 'nearest' });
          }
          if (searchInput) {
            if (!isMobile) searchInput.focus();
            searchInput.oninput = function () {
              renderOpts(searchInput.value);
              positionMenu();
            };
          }

          var setActive = function (idx) {
            if (visibleBtns.length === 0) return;
            if (activeIdx >= 0 && visibleBtns[activeIdx]) visibleBtns[activeIdx].classList.remove('is-active');
            activeIdx = (idx + visibleBtns.length) % visibleBtns.length;
            var target = visibleBtns[activeIdx];
            target.classList.add('is-active');
            if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
          };

          var onDocClick = function (ev) {
            if (!menu.contains(ev.target) && !wrap.contains(ev.target)) {
              closeAllCustomSelects();
            }
          };
          var onKey = function (ev) {
            if (ev.key === 'Escape') {
              ev.preventDefault();
              closeAllCustomSelects();
              btn.focus();
            } else if (ev.key === 'ArrowDown') {
              ev.preventDefault();
              setActive(activeIdx + 1);
            } else if (ev.key === 'ArrowUp') {
              ev.preventDefault();
              setActive(activeIdx - 1);
            } else if (ev.key === 'Enter' && activeIdx >= 0 && visibleBtns[activeIdx] && document.activeElement !== btn) {
              ev.preventDefault();
              visibleBtns[activeIdx].click();
            }
          };
          var onResize = function () {
            if (!isMobile) closeAllCustomSelects();
          };
          var onScroll = function (ev) {
            if (isMobile) return;
            if (ev && menu.contains(ev.target)) return;
            positionMenu();
          };

          setTimeout(function () {
            document.addEventListener('mousedown', onDocClick, true);
            document.addEventListener('touchstart', onDocClick, true);
          }, 0);
          document.addEventListener('keydown', onKey, true);
          window.addEventListener('resize', onResize);
          window.addEventListener('scroll', onScroll, true);

          activeCustomSelectCleanup = function () {
            btn.setAttribute('aria-expanded', 'false');
            document.removeEventListener('mousedown', onDocClick, true);
            document.removeEventListener('touchstart', onDocClick, true);
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener('resize', onResize);
            window.removeEventListener('scroll', onScroll, true);
            if (selectBackdrop) {
              releaseBodyScrollLock();
              if (selectBackdrop.parentNode) selectBackdrop.parentNode.removeChild(selectBackdrop);
            } else if (menu.parentNode) {
              menu.parentNode.removeChild(menu);
            }
          };
        };

        btn.onclick = function (ev) {
          ev.stopPropagation();
          openMenu();
        };
      })(selects[i]);
    }
  }

  function enhanceCustomFileInputs(container) {
    var scope = container || document;
    var inputs = scope.querySelectorAll('input[type="file"]:not([data-rok-enhanced]):not([data-no-enhance]):not(.hidden)');
    for (var i = 0; i < inputs.length; i++) {
      (function (inp) {
        inp.setAttribute('data-rok-enhanced', '1');
        var wrap = document.createElement('div');
        wrap.className = 'rok-file-picker';
        if (inp.style.flex) { wrap.style.flex = inp.style.flex; inp.style.flex = ''; }
        if (inp.style.marginBottom) { wrap.style.marginBottom = inp.style.marginBottom; inp.style.marginBottom = ''; }
        if (inp.style.width === '100%') { wrap.style.width = '100%'; inp.style.width = ''; }
        if (inp.parentNode) inp.parentNode.insertBefore(wrap, inp);
        inp.classList.add('rok-file-native');
        inp.setAttribute('tabindex', '-1');
        wrap.appendChild(inp);

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rok-file-btn';
        btn.textContent = t('选择文件', 'Choose file');
        btn.onclick = function () { inp.click(); };
        var nameEl = document.createElement('span');
        nameEl.className = 'rok-file-name';
        nameEl.textContent = t('未选择文件', 'No file selected');
        wrap.appendChild(btn);
        wrap.appendChild(nameEl);

        inp.addEventListener('change', function () {
          var files = inp.files;
          if (files && files.length > 0) {
            nameEl.textContent = files.length === 1 ? files[0].name : files.length + t(' 个文件', ' files');
          } else {
            nameEl.textContent = t('未选择文件', 'No file selected');
          }
        });
      })(inputs[i]);
    }
  }

  function checkboxHtml(id, checked, label, dataAttr) {
    return (
      '<label class="rok-check">' +
      '<input type="checkbox" ' + (id ? 'id="' + esc(id) + '" ' : '') + (dataAttr || '') + (checked ? ' checked' : '') + ' />' +
      '<span class="rok-check-box">' + CHECK_SVG + '</span>' +
      '<span>' + label + '</span>' +
      '</label>'
    );
  }
`;
