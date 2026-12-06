#include "runtime.h"

typedef struct { TscError _base; } AppError;
static AppError AppError_new(String msg) { AppError s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int32_t value; AppError error; }; } Result_i32_AppError;

typedef struct { int32_t _state; Result_i32_AppError _result; bool _done; } fetchV_state;

static void fetchV_poll(fetchV_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_AppError){.ok = true, .value = 5};
            self->_done = true;
            return;
    }
}

Result_i32_AppError make_i32(int32_t v) {
    if (v < 0) {
        return (Result_i32_AppError){.ok = false, .error = AppError_new(STR_LIT("neg"))};
    }
    return (Result_i32_AppError){.ok = true, .value = v * 10};
}

typedef struct { int32_t _state; int _result; bool _done; fetchV_state _await_0; } main_state;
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
            self->_await_0 = (fetchV_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            fetchV_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_0;
            int32_t w = self->_await_0._result.value;
            Result_i32_AppError _res_1 = make_i32(-1);
            if (!_res_1.ok) { self->_await_0._result = (Result_i32_AppError){.ok = false, .error = _res_1.error}; goto _catch_0; }
            const int32_t a = _res_1.value;
            tsc_out_i32((int32_t)((uint32_t)w + (uint32_t)a));
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                AppError e = self->_await_0._result.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_i32_AppError_free(&self->_await_0._result);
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
