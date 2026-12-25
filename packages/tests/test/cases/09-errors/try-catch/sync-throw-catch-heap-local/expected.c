#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t v; } Box;
typedef struct { TscError _base; } AppError;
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

Result_void_AppError f(void) {
    Box *_heap_0 = (Box *)tsc_malloc(sizeof(Box));
    *_heap_0 = (Box){0};
    Box *keep = _heap_0;
    keep->v = 7;
    AppError _caught_1_0 = {0};
    _caught_1_0 = AppError_new(STR_LIT("boom"));
    goto _catch_1_0;
    _catch_1_0:;
    String _tmp_2 = tsc_string_concat(STR_LIT("caught "), _caught_1_0._base.message);
    tsc_out_string(_tmp_2);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_2);
    AppError_free(&_caught_1_0);
    goto _catch_end_1;
    _catch_end_1:;
    String _tsc_cat_3 = tsc_i32_to_string(keep->v);
    String _tmp_4 = tsc_string_concat(STR_LIT("after v="), _tsc_cat_3);
    tsc_out_string(_tmp_4);
    tsc_out_ch('\n');
    tsc_string_release(_tsc_cat_3);
    tsc_string_release(_tmp_4);
    if (keep != NULL) { tsc_free(keep); }
    return (Result_void_AppError){.ok = true};
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

void _tsc_main(void) {
    Result_void_AppError _res_5 = f();
    if (!_res_5.ok) {
        AppError e = _res_5.error;
        String _tmp_6 = tsc_string_concat(STR_LIT("outer "), e._base.message);
        tsc_out_string(_tmp_6);
        tsc_out_ch('\n');
        tsc_string_release(_tmp_6);
    }
    Result_void_AppError_free(&_res_5);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
