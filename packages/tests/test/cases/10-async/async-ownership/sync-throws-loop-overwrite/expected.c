#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { String value; AppError error; }; } Result_string_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_string_AppError mk_string(String tag) {
    return (Result_string_AppError){.ok = true, .value = tsc_string_concat(STR_LIT("v: "), tag)};
}

typedef struct {
    int32_t _state; int _result; bool _done;
    String v;
} churn_state;

typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;
static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

static void churn_poll(churn_state *self) {
    switch (self->_state) {
        case 0:
            int32_t i = 0;
            self->_state = 1;
            /* fall through */
case_1:
        case 1:
            if (!(i < 3)) { goto for_1_end; }
            Result_void_AppError _try_err_0 = {0};
            Result_string_AppError _res_1 = mk_string(STR_LIT("x"));
            if (!_res_1.ok) { _try_err_0 = (Result_void_AppError){.ok = false, .error = _res_1.error}; goto _catch_0; }
            tsc_string_release(self->v);
            self->v = _res_1.value;
            tsc_out_string(self->v);
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                AppError e = _try_err_0.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_void_AppError_free(&_try_err_0);
            }
            _after_0: ;
for_1_cont:
            i++;
            if (!(i < 3)) { goto for_1_end; }
            self->_state = 1;
            goto case_1;
for_1_end:
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->v);
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; churn_state _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
            self->_await_0 = (churn_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            churn_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done) {
        main_poll(&_main_sm);
    }
    return 0;
}
