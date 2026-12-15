#include "runtime.h"

typedef struct { int32_t v; } Boxed;

static Boxed Boxed_new(void) {
    Boxed self = {0};
    self.v = 5;
    return self;
}

static Boxed _boxed_pool[2];
static uint8_t _boxed_pool_mask = 0;

static Boxed *Boxed_alloc(void) {
    for (int _i = 0; _i < 2; _i++) {
        if (!(_boxed_pool_mask & ((uint8_t)1 << _i))) {
            _boxed_pool_mask |= ((uint8_t)1 << _i);
            return &_boxed_pool[_i];
        }
    }
    return NULL;
}

static void Boxed_drop(Boxed *self) {
    if (self) _boxed_pool_mask &= ~((uint8_t)1 << (self - _boxed_pool));
}

int main(void) {
    TSC_INIT();
    TscError _catch_err_0 = {0};
    Boxed *_pool_1 = Boxed_alloc();
    if (_pool_1 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Boxed") };
        goto _catch_0;
    }
    *_pool_1 = Boxed_new();
    Boxed *a = _pool_1;
    tsc_out_i32(a->v);
    tsc_out_ch('\n');
    Boxed_drop(a);
    a = NULL;
    Boxed *_pool_2 = Boxed_alloc();
    if (_pool_2 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Boxed") };
        goto _catch_0;
    }
    *_pool_2 = Boxed_new();
    Boxed *b = _pool_2;
    b->v = 7;
    Boxed_drop(b);
    b = NULL;
    Boxed *_pool_3 = Boxed_alloc();
    if (_pool_3 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Boxed") };
        goto _catch_0;
    }
    *_pool_3 = Boxed_new();
    Boxed *c = _pool_3;
    tsc_out_i32(c->v);
    tsc_out_ch('\n');
    goto _catch_end_0;
    _catch_0:
    tsc_out_str("pool full\n");
    _catch_end_0:;
    return 0;
}
