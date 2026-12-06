#include "runtime.h"

typedef struct { TscError _base; } ErrA;
static ErrA ErrA_new(String msg) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { TscError _base; } ErrB;
static ErrB ErrB_new(String msg) { ErrB s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int32_t value; ErrA error; }; } Result_i32_ErrA;

Result_i32_ErrA syncA(void) {
    return (Result_i32_ErrA){.ok = false, .error = ErrA_new(STR_LIT("sync-a"))};
}

typedef struct { bool ok; union { int32_t value; ErrB error; }; } Result_i32_ErrB;

typedef struct { int32_t _state; Result_i32_ErrB _result; bool _done; } innerB_state;

static void innerB_poll(innerB_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_ErrB){.ok = false, .error = ErrB_new(STR_LIT("b-boom"))};
            self->_done = true;
            return;
    }
}
typedef enum { _Err_ErrA = 0, _Err_ErrB = 1 } _ErrTag_ErrA_ErrB;
typedef struct {
    _ErrTag_ErrA_ErrB tag;
    union { ErrA _0; ErrB _1; };
} _ErrUnion_ErrA_ErrB;

typedef struct {
    bool ok;
    union { int _dummy; _ErrUnion_ErrA_ErrB error; };
} Result_void_ErrA_ErrB;

typedef struct {
    int32_t _state; Result_void_ErrA_ErrB _result; bool _done;
    int32_t v;
    innerB_state _await_0;
} main_state;
static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void ErrB_free(ErrB *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_ErrA_ErrB_free(Result_void_ErrA_ErrB *r) {
    if (!r->ok) {
        switch (r->error.tag) {
            case _Err_ErrA: ErrA_free(&r->error._0); break;
            case _Err_ErrB: ErrB_free(&r->error._1); break;
            default: break;
        }
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            ;
            Result_void_ErrA_ErrB _try_err_0 = {0};
            Result_i32_ErrA _res_1 = syncA();
            if (!_res_1.ok) { _try_err_0 = (Result_void_ErrA_ErrB){.ok = false, .error = (_ErrUnion_ErrA_ErrB){.tag = _Err_ErrA, ._0 = _res_1.error}}; goto _catch_0; }
            self->v = _res_1.value;
            self->_await_0 = (innerB_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            innerB_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) { _try_err_0 = (Result_void_ErrA_ErrB){.ok = false, .error = (_ErrUnion_ErrA_ErrB){.tag = _Err_ErrB, ._1 = self->_await_0._result.error}}; goto _catch_0; }
            int32_t b = self->_await_0._result.value;
            tsc_out_i32((int32_t)((uint32_t)self->v + (uint32_t)b));
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                if (_try_err_0.error.tag == _Err_ErrA) {
                (void)_try_err_0.error._0;
                tsc_out_str("A-sync\n");
                Result_void_ErrA_ErrB_free(&_try_err_0);
                } else if (_try_err_0.error.tag == _Err_ErrB) {
                (void)_try_err_0.error._1;
                tsc_out_str("B-async\n");
                Result_void_ErrA_ErrB_free(&_try_err_0);
                }
            }
            _after_0: ;
            self->_result = (Result_void_ErrA_ErrB){.ok = true};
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
