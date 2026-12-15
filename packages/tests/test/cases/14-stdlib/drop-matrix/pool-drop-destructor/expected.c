#include "runtime.h"

typedef struct { String label; } Tagged;
typedef struct { bool ok; union { int _dummy; TscError error; }; } Result_void_TscError;

static Tagged Tagged_new(String s) {
    Tagged self = {0};
    { String _tsc_tmp = s; tsc_string_retain(_tsc_tmp); tsc_string_release(self.label); self.label = _tsc_tmp; }
    return self;
}

static Tagged _tagged_pool[2];
static uint8_t _tagged_pool_mask = 0;

static Tagged *Tagged_alloc(void) {
    for (int _i = 0; _i < 2; _i++) {
        if (!(_tagged_pool_mask & ((uint8_t)1 << _i))) {
            _tagged_pool_mask |= ((uint8_t)1 << _i);
            return &_tagged_pool[_i];
        }
    }
    return NULL;
}

static void Tagged_free(Tagged *self) {
    if (!self) return;
    tsc_string_release(self->label);
}

static void Tagged_drop(Tagged *self) {
    if (self) { Tagged_free(self); _tagged_pool_mask &= ~((uint8_t)1 << (self - _tagged_pool)); }
}

Result_void_TscError churn(void) {
    Tagged *_pool_0 = Tagged_alloc();
    if (_pool_0 == NULL) {
        return (Result_void_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Tagged") }};
    }
    *_pool_0 = Tagged_new(STR_LIT("alpha"));
    Tagged *t = _pool_0;
    tsc_out_string(t->label);
    tsc_out_ch('\n');
    Tagged_drop(t);
    t = NULL;
    Tagged *_pool_1 = Tagged_alloc();
    if (_pool_1 == NULL) {
        return (Result_void_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Tagged") }};
    }
    *_pool_1 = Tagged_new(STR_LIT("beta"));
    Tagged *u = _pool_1;
    tsc_out_string(u->label);
    tsc_out_ch('\n');
    Tagged_drop(u);
    return (Result_void_TscError){.ok = true};
}

static void Result_void_TscError_free(Result_void_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

void _tsc_main(void) {
    Result_void_TscError _res_2 = churn();
    if (!_res_2.ok) {
        (void)_res_2.error;
        tsc_out_str("pool full\n");
        Result_void_TscError_free(&_res_2);
        return;
    }
    Result_void_TscError_free(&_res_2);
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_heap());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
