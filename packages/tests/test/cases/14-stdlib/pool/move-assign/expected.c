#include "runtime.h"

typedef struct { bool active; } Spark;
typedef struct { bool ok; union { int _dummy; TscError error; }; } Result_void_TscError;

static Spark _spark_pool[4];
static uint8_t _spark_pool_mask = 0;

static Spark *Spark_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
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

Result_void_TscError test(void) {
    Spark *_pool_0 = Spark_alloc();
    if (_pool_0 == NULL) {
        return (Result_void_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Spark") }};
    }
    *_pool_0 = (Spark){0};
    Spark *a = _pool_0;
    a->active = true;
    Spark *b = a;
    a = NULL;
    if (b != NULL) {
        tsc_out_bool(b->active);
        tsc_out_ch('\n');
    }
    Spark_drop(b);
    return (Result_void_TscError){.ok = true};
}

int main(void) {
    TSC_INIT();
    return 0;
}
