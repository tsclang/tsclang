#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { AppError err; } Holder;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String m) {
    AppError self = {0};
    { String _tsc_tmp = m; tsc_string_retain(_tsc_tmp); tsc_string_release(self._base.message); self._base.message = _tsc_tmp; }
    return self;
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static Holder Holder_new(AppError e) {
    Holder self = {0};
    { AppError _tsc_tmp = e; tsc_string_retain(_tsc_tmp._base.message); AppError_free(&self.err); self.err = _tsc_tmp; }
    AppError_free(&e);
    return self;
}

static void Holder_free(Holder *self) {
    if (!self) return;
    AppError_free(&self->err);
}

Result_void_AppError f_Holder(Holder h) {
    AppError _caught_0_0 = {0};
    _caught_0_0 = h.err;
    tsc_string_retain(_caught_0_0._base.message);
    goto _catch_0_0;
    _catch_0_0:;
    String _tmp_1 = tsc_string_concat(STR_LIT("caught "), _caught_0_0._base.message);
    tsc_out_string(_tmp_1);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_1);
    AppError_free(&_caught_0_0);
    goto _catch_end_0;
    _catch_end_0:;
    tsc_out_str("after\n");
    String _tmp_2 = tsc_string_concat(STR_LIT("owner "), h.err._base.message);
    tsc_out_string(_tmp_2);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_2);
    Holder_free(&h);
    return (Result_void_AppError){.ok = true};
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    String _arg_3 = tsc_string_concat(STR_LIT("bo"), STR_LIT("om"));
    Holder h = Holder_new(AppError_new(_arg_3));
    tsc_string_release(_arg_3);
    Result_void_AppError _res_4 = f_Holder(h);
    if (!_res_4.ok) {
        AppError e = _res_4.error;
        String _tmp_5 = tsc_string_concat(STR_LIT("outer "), e._base.message);
        tsc_out_string(_tmp_5);
        tsc_out_ch('\n');
    h = (Holder){0};
        tsc_string_release(_tmp_5);
    }
    Result_void_AppError_free(&_res_4);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    Holder_free(&h);
    return 0;
}
