#include "runtime.h"

typedef struct { int32_t n; } Cell;

static Cell _cell_pool[1];
static uint8_t _cell_pool_mask = 0;

static Cell *Cell_alloc(void) {
    for (int _i = 0; _i < 1; _i++) {
        if (!(_cell_pool_mask & ((uint8_t)1 << _i))) {
            _cell_pool_mask |= ((uint8_t)1 << _i);
            return &_cell_pool[_i];
        }
    }
    return NULL;
}

static void Cell_drop(Cell *self) {
    if (self) _cell_pool_mask &= ~((uint8_t)1 << (self - _cell_pool));
}

int main(void) {
    TSC_INIT();
    TscError _catch_err_0 = {0};
    Cell *_pool_1 = Cell_alloc();
    if (_pool_1 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Cell") };
        goto _catch_0;
    }
    *_pool_1 = (Cell){0};
    Cell *a = _pool_1;
    a->n = 9;
    Cell_drop(a);
    a = NULL;
    Cell *_pool_2 = Cell_alloc();
    if (_pool_2 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Cell") };
        goto _catch_0;
    }
    *_pool_2 = (Cell){0};
    Cell *b = _pool_2;
    tsc_out_i32(b->n);
    tsc_out_ch('\n');
    goto _catch_end_0;
    _catch_0:
    tsc_out_str("pool full\n");
    _catch_end_0:;
    return 0;
}
