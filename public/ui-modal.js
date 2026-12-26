'use strict';

/* ============================================================
 * 全站自有弹窗组件 UIDialog
 * 统一替代浏览器原生 alert / confirm / prompt，主题随站点切换。
 * 复用 style.css 的 .modal-* 类，无需在各页面预置 DOM。
 * API（均返回 Promise）：
 *   UIDialog.alert({ title, message, okText })                          -> void
 *   UIDialog.confirm({ title, message, okText, cancelText, danger })    -> boolean
 *   UIDialog.prompt({ title, message, value, placeholder, password })   -> string|null
 *   UIDialog.choice({ title, message, choices, cancelText })            -> value|null
 *   UIDialog.form({ title, message, fields, okText, cancelText })       -> object|null
 * ============================================================ */
(function (global) {
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var current = null; // { done }

  // 打开新弹窗前先关闭上一个（避免叠加）
  function closeCurrent() {
    if (current && current.done) current.done(undefined);
  }

  // build(card, overlay, done) -> { onConfirm(done), onCancel(done), focus() }
  function open(build) {
    closeCurrent();
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.tabIndex = -1;

    var card = document.createElement('div');
    card.className = 'modal-card';
    overlay.appendChild(card);

    var settled = false;
    var api = {};
    function finish(value) {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      overlay.removeEventListener('mousedown', onBackdrop);
      if (current && current.done === finish) current = null;
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (api.resolve) api.resolve(value);
    }
    function onBackdrop(e) {
      if (e.target === overlay) (api.onCancel || function (d) { d(null); })(finish);
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        (api.onCancel || function (d) { d(null); })(finish);
      } else if (e.key === 'Enter' && !e.shiftKey) {
        if ((e.target && e.target.tagName) === 'TEXTAREA') return;
        e.preventDefault(); e.stopPropagation();
        (api.onConfirm || function (d) { d(); })(finish);
      }
    }

    api = build(card, overlay, finish) || {};
    document.body.appendChild(overlay);
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('mousedown', onBackdrop);
    current = { done: finish };

    setTimeout(function () {
      if (!overlay.parentNode) return;
      var focusEl = api.focus && api.focus();
      if (focusEl && focusEl.focus) focusEl.focus(); else overlay.focus();
    }, 30);

    return new Promise(function (resolve) { api.resolve = resolve; });
  }

  function head(title) {
    return '<div class="modal-title">' + esc(title || '提示') + '</div>';
  }
  function msg(text) {
    return text ? '<div class="modal-message">' + esc(text) + '</div>' : '';
  }
  function actions(cancelText, okText, danger) {
    return '<div class="modal-actions">'
      + (cancelText === null ? '' : '<button type="button" class="secondary" data-ud="cancel">' + esc(cancelText || '取消') + '</button>')
      + '<button type="button" class="primary' + (danger ? ' modal-btn-danger' : '') + '" data-ud="ok">'
      + esc(okText || '确定') + '</button>'
      + '</div>';
  }

  var UIDialog = {
    alert: function (opts) {
      opts = opts || {};
      return open(function (card, overlay, done) {
        card.innerHTML = head(opts.title || '提示') + msg(opts.message)
          + '<div class="modal-actions"><button type="button" class="primary" data-ud="ok">'
          + esc(opts.okText || '知道了') + '</button></div>';
        var ok = card.querySelector('[data-ud="ok"]');
        ok.addEventListener('click', function () { done(); });
        return {
          onConfirm: function (d) { d(); },
          onCancel: function (d) { d(); },
          focus: function () { return ok; }
        };
      });
    },

    confirm: function (opts) {
      opts = opts || {};
      var hasCancel = opts.cancelText !== null;
      return open(function (card, overlay, done) {
        card.innerHTML = head(opts.title || '确认') + msg(opts.message)
          + '<div class="modal-actions">'
          + (hasCancel ? '<button type="button" class="secondary" data-ud="cancel">' + esc(opts.cancelText || '取消') + '</button>' : '')
          + '<button type="button" class="primary' + (opts.danger ? ' modal-btn-danger' : '') + '" data-ud="ok">'
          + esc(opts.okText || '确定') + '</button>'
          + '</div>';
        var ok = card.querySelector('[data-ud="ok"]');
        var cancel = card.querySelector('[data-ud="cancel"]');
        ok.addEventListener('click', function () { done(true); });
        if (cancel) cancel.addEventListener('click', function () { done(false); });
        return {
          onConfirm: function (d) { d(true); },
          onCancel: function (d) { d(false); },
          focus: function () { return ok; }
        };
      }).then(function (v) { return v === true; });
    },

    prompt: function (opts) {
      opts = opts || {};
      return open(function (card, overlay, done) {
        card.innerHTML = head(opts.title || '请输入') + msg(opts.message)
          + '<input type="' + (opts.password ? 'password' : 'text') + '" class="modal-input" data-ud="input" '
          + 'placeholder="' + esc(opts.placeholder || '') + '" value="' + esc(opts.value || '') + '" '
          + (opts.maxlength ? 'maxlength="' + Number(opts.maxlength) + '"' : '') + ' />'
          + actions(opts.cancelText, opts.okText || '保存');
        var input = card.querySelector('[data-ud="input"]');
        var cancelBtn = card.querySelector('[data-ud="cancel"]');
        card.querySelector('[data-ud="ok"]').addEventListener('click', function () { done(input.value.trim()); });
        if (cancelBtn) cancelBtn.addEventListener('click', function () { done(null); });
        return {
          onConfirm: function (d) { d(input.value.trim()); },
          onCancel: function (d) { d(null); },
          focus: function () { return input; }
        };
      }).then(function (v) { return v == null ? null : v; });
    },

    choice: function (opts) {
      opts = opts || {};
      var choices = opts.choices || [];
      return open(function (card, overlay, done) {
        card.innerHTML = head(opts.title || '请选择') + msg(opts.message)
          + '<div class="choice-actions">' + choices.map(function (c) {
            return '<button type="button" class="choice-btn" data-ud="pick" data-value="' + esc(c.value) + '">'
              + '<b>' + esc(c.label) + '</b><small>' + esc(c.desc || '') + '</small></button>';
          }).join('') + '</div>'
          + '<div class="modal-actions"><button type="button" class="secondary" data-ud="cancel">'
          + esc(opts.cancelText || '取消') + '</button></div>';
        var picks = card.querySelectorAll('[data-ud="pick"]');
        var picked;
        Array.prototype.forEach.call(picks, function (b) {
          b.addEventListener('click', function () { picked = b.dataset.value; done(picked); });
        });
        card.querySelector('[data-ud="cancel"]').addEventListener('click', function () { done(null); });
        return {
          onConfirm: function (d) { d(picked === undefined ? null : picked); },
          onCancel: function (d) { d(null); },
          focus: function () { return picks[0] || card; }
        };
      }).then(function (v) { return v == null ? null : v; });
    },

    form: function (opts) {
      opts = opts || {};
      var fields = opts.fields || [];
      return open(function (card, overlay, done) {
        var html = head(opts.title || '编辑') + msg(opts.message) + '<div class="ud-form">';
        fields.forEach(function (f) {
          var label = '<label class="ud-field"><span>' + esc(f.label || f.key) + '</span>';
          var val = f.value == null ? '' : f.value;
          if (f.type === 'select') {
            var options = (f.options || []).map(function (o) {
              var v = typeof o === 'object' ? o.value : o;
              var t = typeof o === 'object' ? o.label : o;
              return '<option value="' + esc(v) + '"' + (String(v) === String(val) ? ' selected' : '') + '>'
                + esc(t) + '</option>';
            }).join('');
            label += '<select data-ud="field" data-key="' + esc(f.key) + '">' + options + '</select>';
          } else if (f.type === 'textarea') {
            label += '<textarea data-ud="field" data-key="' + esc(f.key) + '" rows="' + (f.rows || 3)
              + '" placeholder="' + esc(f.placeholder || '') + '">' + esc(val) + '</textarea>';
          } else {
            label += '<input type="' + (f.type || 'text') + '" data-ud="field" data-key="' + esc(f.key)
              + '" value="' + esc(val) + '" placeholder="' + esc(f.placeholder || '') + '" '
              + (f.maxlength ? 'maxlength="' + Number(f.maxlength) + '"' : '') + ' />';
          }
          if (f.hint) label += '<small class="hint">' + esc(f.hint) + '</small>';
          label += '</label>';
          html += label;
        });
        html += '</div>' + actions(opts.cancelText, opts.okText || '保存');
        card.innerHTML = html;
        var inputs = card.querySelectorAll('[data-ud="field"]');

        function submit(d) {
          var out = {};
          Array.prototype.forEach.call(inputs, function (el) { out[el.dataset.key] = el.value.trim(); });
          for (var i = 0; i < fields.length; i++) {
            if (fields[i].required && !out[fields[i].key]) {
              var el = card.querySelector('[data-ud="field"][data-key="' + fields[i].key + '"]');
              if (el && el.focus) el.focus();
              card.classList.remove('ud-shake');
              void card.offsetWidth;
              card.classList.add('ud-shake');
              return; // 校验失败不关闭
            }
          }
          d(out);
        }
        card.querySelector('[data-ud="ok"]').addEventListener('click', function () { submit(done); });
        var cancelBtn = card.querySelector('[data-ud="cancel"]');
        if (cancelBtn) cancelBtn.addEventListener('click', function () { done(null); });
        return {
          onConfirm: submit,
          onCancel: function (d) { d(null); },
          focus: function () { return inputs[0] || card; }
        };
      }).then(function (v) { return v == null ? null : v; });
    }
  };

  global.UIDialog = UIDialog;
})(window);
