#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError fail_string(String path) {
    String _arg_0 = tsc_string_concat(STR_LIT("cannot open: "), path);
    AppError _thrown_1 = AppError_new(_arg_0);
    tsc_string_release(_arg_0);
    return (Result_void_AppError){.ok = false, .error = _thrown_1};
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        Result_void_AppError _res_2 = fail_string(STR_LIT("a.txt"));
        if (!_res_2.ok) {
            AppError e = _res_2.error;
            String note = tsc_string_concat_n((String[]){ STR_LIT("["), e._base.message, STR_LIT("]") }, 3);
            String _lit_3[] = {note, note};
            String *_d_4 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
            memcpy(_d_4, _lit_3, 2 * sizeof(String));
            Array_string parts = {.data = _d_4, .length = 2, .capacity = 2};
            tsc_string_retain(parts.data[0]);
            tsc_string_retain(parts.data[1]);
            tsc_out_string(parts.data[0]);
            tsc_out_ch('\n');
            tsc_array_free_string(&parts);
            tsc_string_release(note);
        }
        Result_void_AppError_free(&_res_2);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
