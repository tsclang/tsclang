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

typedef struct { int32_t _state; Result_i32_AppError _result; bool _done; } work_state;

static void work_poll(work_state *self) {
    switch (self->_state) {
        case 0:
            Result_i32_AppError _res_0 = make_i32(-1);
            if (!_res_0.ok) {
                self->_result = (Result_i32_AppError){.ok = false, .error = _res_0.error};
                self->_done = true;
                return;
            }
            const int32_t a = _res_0.value;
            self->_result = (Result_i32_AppError){.ok = true, .value = a};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int _result; bool _done; work_state _await_0; } main_state;
static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_i32_AppError_free(Result_i32_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (work_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            work_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_1;
            int32_t r = self->_await_0._result.value;
            tsc_out_i32(r);
            tsc_out_ch('\n');
            goto _after_1;
            _catch_1: {
                AppError e = self->_await_0._result.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_i32_AppError_free(&self->_await_0._result);
            }
            _after_1: ;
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
