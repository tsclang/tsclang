#include "runtime.h"

typedef struct { int32_t id; int32_t temp; } Sensor;
typedef struct { bool ok; union { Sensor * value; TscError error; }; } Result_Sensor___TscError;

static Sensor Sensor_new(int32_t id, int32_t temp) {
    Sensor self = {0};
    self.id = id;
    self.temp = temp;
    return self;
}

static Sensor _sensor_pool[4];
static uint8_t _sensor_pool_mask = 0;

static Sensor *Sensor_alloc(void) {
    for (int _i = 0; _i < 4; _i++) {
        if (!(_sensor_pool_mask & ((uint8_t)1 << _i))) {
            _sensor_pool_mask |= ((uint8_t)1 << _i);
            return &_sensor_pool[_i];
        }
    }
    return NULL;
}

Result_Sensor___TscError makeSensor_i32_i32(int32_t id, int32_t t) {
    Sensor *_pool_0 = Sensor_alloc();
    if (_pool_0 == NULL) {
        return (Result_Sensor___TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Sensor") }};
    }
    *_pool_0 = Sensor_new(id, t);
    Sensor *s = _pool_0;
    return (Result_Sensor___TscError){.ok = true, .value = s};
}

static void Result_Sensor___TscError_free(Result_Sensor___TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

int main(void) {
    TSC_INIT();
    Result_Sensor___TscError _res_1 = makeSensor_i32_i32(1, 36);
    if (_res_1.ok) {
        Sensor * x = _res_1.value;
        tsc_out_i32((int32_t)(x->id));
        tsc_out_ch('\n');
        tsc_out_i32((int32_t)(x->temp));
        tsc_out_ch('\n');
    } else {
        (void)_res_1.error;
    }
    Result_Sensor___TscError_free(&_res_1);
    return 0;
}
