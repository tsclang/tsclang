#include "runtime.h"

typedef struct { int32_t n; } Slot;

static Slot _slot_pool[1];
static uint8_t _slot_pool_mask = 0;

static Slot *Slot_alloc(void) {
    for (int _i = 0; _i < 1; _i++) {
        if (!(_slot_pool_mask & ((uint8_t)1 << _i))) {
            _slot_pool_mask |= ((uint8_t)1 << _i);
            return &_slot_pool[_i];
        }
    }
    return NULL;
}

static void Slot_drop(Slot *self) {
    if (self) _slot_pool_mask &= ~((uint8_t)1 << (self - _slot_pool));
}

int main(void) {
    TSC_INIT();
    TscError _catch_err_0 = {0};
    Slot *_pool_1 = Slot_alloc();
    if (_pool_1 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Slot") };
        goto _catch_0;
    }
    *_pool_1 = (Slot){0};
    Slot *p = _pool_1;
    p->n = 7;
    Slot_drop(p);
    p = NULL;
    Slot *_pool_2 = Slot_alloc();
    if (_pool_2 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Slot") };
        goto _catch_0;
    }
    *_pool_2 = (Slot){0};
    Slot *q = _pool_2;
    tsc_out_i32(q->n);
    tsc_out_ch('\n');
    goto _catch_end_0;
    _catch_0:
    tsc_out_str("pool full\n");
    _catch_end_0:;
    return 0;
}
