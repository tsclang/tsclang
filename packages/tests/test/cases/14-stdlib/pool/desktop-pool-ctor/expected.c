#include "runtime.h"

typedef struct { int32_t value; } Gem;
typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

static Gem Gem_new(int32_t v) {
    Gem self = {0};
    self.value = v;
    return self;
}

static Gem _gem_pool[4];
static uint8_t _gem_pool_mask = 0;

static Gem *Gem_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
        if (!(_gem_pool_mask & ((uint8_t)1 << _i))) {
            _gem_pool_mask |= ((uint8_t)1 << _i);
            return &_gem_pool[_i];
        }
    }
    return NULL;
}

static void Gem_drop(Gem *self) {
    if (self) _gem_pool_mask &= ~((uint8_t)1 << (self - _gem_pool));
}

Result_i32_TscError _tsc_main(void) {
    Gem *_pool_0 = Gem_alloc();
    if (_pool_0 == NULL) {
        return (Result_i32_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Gem") }};
    }
    *_pool_0 = Gem_new(42);
    Gem *g = _pool_0;
    return (Result_i32_TscError){.ok = true, .value = g->value};
    Gem_drop(g);
}

int main(void) {
    TSC_INIT();
    Result_i32_TscError _res_1 = _tsc_main();
    if (!_res_1.ok) { tsc_panic("E409", _res_1.error.message); }
    tsc_out_i32(_res_1.value);
    tsc_out_ch('\n');
    Result_i32_TscError _unwrap_main = _tsc_main();
    if (!_unwrap_main.ok) { tsc_panic("E409", _unwrap_main.error.message); }
    return _unwrap_main.value;
}
