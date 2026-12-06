#include "runtime.h"

typedef struct { TscError _base; } ErrA;
static ErrA ErrA_new(String msg) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int32_t value; ErrA error; }; } Result_i32_ErrA;

typedef struct { int32_t _state; Result_i32_ErrA _result; bool _done; } innerA_state;

static void innerA_poll(innerA_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_ErrA){.ok = false, .error = ErrA_new(STR_LIT("a-boom"))};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; innerA_state _await_0; } main_state;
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
            self->_await_0 = (innerA_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            innerA_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_0;
            int32_t r = self->_await_0._result.value;
            tsc_out_i32(r);
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                (void)self->_await_0._result.error;
                tsc_out_str("A\n");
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
