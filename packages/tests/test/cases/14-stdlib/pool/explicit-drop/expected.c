#include "runtime.h"

typedef struct { int32_t value; } Gem;
typedef struct { bool ok; union { int _dummy; TscError error; }; } Result_void_TscError;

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

Result_void_TscError test(void) {
    Gem *_pool_0 = Gem_alloc();
    if (_pool_0 == NULL) {
        return (Result_void_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Gem") }};
    }
    *_pool_0 = (Gem){0};
    Gem *g = _pool_0;
    g->value = 99;
    Gem_drop(g);
    g = NULL;
    return (Result_void_TscError){.ok = true};
}

int main(void) {
    TSC_INIT();
    return 0;
}
