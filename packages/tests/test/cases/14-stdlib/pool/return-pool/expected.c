#include "runtime.h"

typedef struct { bool active; } Spark;
typedef struct { bool ok; union { Spark * value; TscError error; }; } Result_Spark___TscError;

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

Result_Spark___TscError create(void) {
    Spark *_pool_0 = Spark_alloc();
    if (_pool_0 == NULL) {
        return (Result_Spark___TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Spark") }};
    }
    *_pool_0 = (Spark){0};
    Spark *s = _pool_0;
    s->active = true;
    return (Result_Spark___TscError){.ok = true, .value = s};
}

static void Result_Spark___TscError_free(Result_Spark___TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

int main(void) {
    TSC_INIT();
    Result_Spark___TscError _res_1 = create();
    if (_res_1.ok) {
        Spark * x = _res_1.value;
        tsc_out_bool(x->active);
        tsc_out_ch('\n');
    } else {
        (void)_res_1.error;
    }
    Result_Spark___TscError_free(&_res_1);
    return 0;
}
