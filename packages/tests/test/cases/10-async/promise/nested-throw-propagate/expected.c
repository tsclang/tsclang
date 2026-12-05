#include "runtime.h"

typedef struct { TscError _base; } ErrA;
static ErrA ErrA_new(String msg) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int32_t value; ErrA error; }; } Result_i32_ErrA;

typedef struct { int32_t _state; Result_i32_ErrA _result; bool _done; int32_t kind; } mayFail_state;

static void mayFail_poll(mayFail_state *self) {
    switch (self->_state) {
        case 0:
            if (self->kind == 1) {
                self->_result = (Result_i32_ErrA){.ok = false, .error = ErrA_new(STR_LIT("boom"))};
                self->_done = true;
                return;
            }
            self->_result = (Result_i32_ErrA){.ok = true, .value = 5};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int _result; bool _done; mayFail_state _await_0; } main_state;
static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_i32_ErrA_free(Result_i32_ErrA *r) {
    if (!r->ok) {
        ErrA_free(&r->error);
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (mayFail_state){0};
            self->_await_0.kind = 1;
            self->_state = 1;
            /* fall through */
        case 1:
            mayFail_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_0;
            int32_t v = self->_await_0._result.value;
            tsc_out_i32(v);
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                (void)self->_await_0._result.error;
                tsc_out_str("caught\n");
                Result_i32_ErrA_free(&self->_await_0._result);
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
