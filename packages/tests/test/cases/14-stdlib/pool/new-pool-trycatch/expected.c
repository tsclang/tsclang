#include "runtime.h"

typedef struct { int32_t value; } Gem;

static Gem _gem_pool[2];
static uint8_t _gem_pool_mask = 0;

static Gem *Gem_alloc(void) {
    for (int _i = 0; _i < 2; _i++) {
        if (!(_gem_pool_mask & ((uint8_t)1 << _i))) {
            _gem_pool_mask |= ((uint8_t)1 << _i);
            return &_gem_pool[_i];
        }
    }
    return NULL;
}

int main(void) {
    TSC_INIT();
    TscError _catch_err_0 = {0};
    Gem *_pool_1 = Gem_alloc();
    if (_pool_1 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Gem") };
        goto _catch_0;
    }
    *_pool_1 = (Gem){0};
    Gem *g = _pool_1;
    g->value = 42;
    tsc_out_i32((int32_t)(g->value));
    tsc_out_ch('\n');
    goto _catch_end_0;
    _catch_0:
    tsc_out_str("pool full\n");
    _catch_end_0:;
    return 0;
}
