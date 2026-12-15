#include "runtime.h"

typedef struct { int32_t energy; } Spark;

static Spark _spark_pool[2];
static uint8_t _spark_pool_mask = 0;

static Spark *Spark_alloc(void) {
    for (int _i = 0; _i < 2; _i++) {
        if (!(_spark_pool_mask & ((uint8_t)1 << _i))) {
            _spark_pool_mask |= ((uint8_t)1 << _i);
            return &_spark_pool[_i];
        }
    }
    return NULL;
}

static void Spark_drop(Spark *self) {
    if (self) _spark_pool_mask &= ~((uint8_t)1 << (self - _spark_pool));
}

int main(void) {
    TSC_INIT();
    TscError _catch_err_0 = {0};
    Spark *_pool_1 = Spark_alloc();
    if (_pool_1 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Spark") };
        goto _catch_0;
    }
    *_pool_1 = (Spark){0};
    Spark *a = _pool_1;
    a->energy = 42;
    Spark_drop(a);
    a = NULL;
    Spark *_pool_2 = Spark_alloc();
    if (_pool_2 == NULL) {
        _catch_err_0 = (TscError){ .message = STR_LIT("pool exhausted: Spark") };
        goto _catch_0;
    }
    *_pool_2 = (Spark){0};
    Spark *b = _pool_2;
    b->energy = 7;
    tsc_out_i32(b->energy);
    tsc_out_ch('\n');
    goto _catch_end_0;
    _catch_0:
    tsc_out_str("pool full\n");
    _catch_end_0:;
    return 0;
}
