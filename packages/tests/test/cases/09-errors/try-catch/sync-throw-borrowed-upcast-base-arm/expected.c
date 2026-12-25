#include "runtime.h"

typedef struct { TscError _base; String url; } MyErr;
typedef struct { MyErr err; } Holder;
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

static Holder Holder_new(MyErr e) {
    Holder self = {0};
    { MyErr _tsc_tmp = e; tsc_string_retain(_tsc_tmp._base.message); tsc_string_retain(_tsc_tmp.url); MyErr_free(&self.err); self.err = _tsc_tmp; }
    MyErr_free(&e);
    return self;
}

static void Holder_free(Holder *self) {
    if (!self) return;
    MyErr_free(&self->err);
}

Result_void_TscError f_Holder(Holder h) {
    TscError _caught_0_0 = {0};
    _caught_0_0 = h.err._base;
    tsc_string_retain(_caught_0_0.message);
    goto _catch_0_0;
    _catch_0_0:;
    String _tmp_1 = tsc_string_concat(STR_LIT("caught "), _caught_0_0.message);
    tsc_out_string(_tmp_1);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_1);
    tsc_string_release(_caught_0_0.message);
    goto _catch_end_0;
    _catch_end_0:;
    tsc_out_str("after\n");
    String _tmp_2 = tsc_string_concat(STR_LIT("owner "), h.err.url);
    tsc_out_string(_tmp_2);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_2);
    Holder_free(&h);
    return (Result_void_TscError){.ok = true};
}

static void Result_void_TscError_free(Result_void_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

int main(void) {
    TSC_INIT();
    String _arg_3 = tsc_string_concat(STR_LIT("bo"), STR_LIT("om"));
    Holder h = Holder_new(MyErr_new(STR_LIT("boom"), _arg_3));
    tsc_string_release(_arg_3);
    Result_void_TscError _res_4 = f_Holder(h);
    if (!_res_4.ok) {
        TscError e = _res_4.error;
        String _tmp_5 = tsc_string_concat(STR_LIT("outer "), e.message);
        tsc_out_string(_tmp_5);
        tsc_out_ch('\n');
    h = (Holder){0};
        tsc_string_release(_tmp_5);
    }
    Result_void_TscError_free(&_res_4);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    Holder_free(&h);
    return 0;
}
