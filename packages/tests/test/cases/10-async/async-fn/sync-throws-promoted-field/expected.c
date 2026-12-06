#include "runtime.h"

typedef struct { TscError _base; } AppError;
static AppError AppError_new(String msg) { AppError s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int32_t value; AppError error; }; } Result_i32_AppError;

Result_i32_AppError make_i32(int32_t v) {
    if (v < 0) {
        return (Result_i32_AppError){.ok = false, .error = AppError_new(STR_LIT("neg"))};
    }
    return (Result_i32_AppError){.ok = true, .value = v * 10};
}

typedef struct { int32_t _state; int _result; bool _done; } tick_state;

static void tick_poll(tick_state *self) {
    switch (self->_state) {
        case 0:
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    int32_t a;
    tick_state _await_0;
} main_state;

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

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            ;
            Result_void_AppError _try_err_0 = {0};
            Result_i32_AppError _res_1 = make_i32(7);
            if (!_res_1.ok) { _try_err_0 = (Result_void_AppError){.ok = false, .error = _res_1.error}; goto _catch_0; }
            self->a = _res_1.value;
            tsc_out_i32(self->a);
            tsc_out_ch('\n');
            self->_await_0 = (tick_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            tick_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            tsc_out_i32(self->a);
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                AppError e = _try_err_0.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_void_AppError_free(&_try_err_0);
            }
            _after_0: ;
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
