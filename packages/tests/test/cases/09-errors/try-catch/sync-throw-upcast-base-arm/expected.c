#include "runtime.h"

typedef struct { TscError _base; String url; } MyErr;
typedef struct { bool ok; union { int _dummy; TscError error; }; } Result_void_TscError;

static MyErr MyErr_new(String m, String u) {
    MyErr self = {0};
    { String _tsc_tmp = m; tsc_string_retain(_tsc_tmp); tsc_string_release(self._base.message); self._base.message = _tsc_tmp; }
    { String _tsc_tmp = u; tsc_string_retain(_tsc_tmp); tsc_string_release(self.url); self.url = _tsc_tmp; }
    return self;
}

static void MyErr_free(MyErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
    tsc_string_release(self->url);
}

Result_void_TscError f(void) {
    Result_void_TscError _result = {0};
    MyErr e = {0};
    String _arg_0 = tsc_string_concat(STR_LIT("bo"), STR_LIT("om"));
    e = MyErr_new(STR_LIT("boom"), _arg_0);
    tsc_string_release(_arg_0);
    TscError _caught_1_0 = {0};
    _caught_1_0 = e._base;
    tsc_string_retain(_caught_1_0.message);
    goto _catch_1_0;
    _catch_1_0:;
    String _tmp_2 = tsc_string_concat(STR_LIT("caught "), _caught_1_0.message);
    tsc_out_string(_tmp_2);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_2);
    tsc_string_release(_caught_1_0.message);
    goto _catch_end_1;
    _catch_end_1:;
    tsc_out_str("after\n");
        _result = (Result_void_TscError){.ok = true};
        goto cleanup;
    cleanup:
        MyErr_free(&e);
        return _result;
}

static void Result_void_TscError_free(Result_void_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

int main(void) {
    TSC_INIT();
    Result_void_TscError _res_3 = f();
    if (!_res_3.ok) {
        TscError e = _res_3.error;
        String _tmp_4 = tsc_string_concat(STR_LIT("outer "), e.message);
        tsc_out_string(_tmp_4);
        tsc_out_ch('\n');
        tsc_string_release(_tmp_4);
    }
    Result_void_TscError_free(&_res_3);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
