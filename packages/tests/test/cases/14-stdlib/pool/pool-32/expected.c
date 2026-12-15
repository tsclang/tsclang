#include "runtime.h"

typedef struct { int32_t id; } Item;
typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

static Item _item_pool[32];
static uint32_t _item_pool_mask = 0;

static Item *Item_alloc(void) {
    for (int _i = 0; _i < 32; _i++) {
        if (!(_item_pool_mask & ((uint32_t)1 << _i))) {
            _item_pool_mask |= ((uint32_t)1 << _i);
            return &_item_pool[_i];
        }
    }
    return NULL;
}

static void Item_drop(Item *self) {
    if (self) _item_pool_mask &= ~((uint32_t)1 << (self - _item_pool));
}

Result_i32_TscError _tsc_main(void) {
    Item *_pool_0 = Item_alloc();
    if (_pool_0 == NULL) {
        return (Result_i32_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Item") }};
    }
    *_pool_0 = (Item){0};
    Item *a = _pool_0;
    a->id = 1;
    return (Result_i32_TscError){.ok = true, .value = a->id};
    Item_drop(a);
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
