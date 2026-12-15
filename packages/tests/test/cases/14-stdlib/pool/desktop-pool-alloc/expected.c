#include "runtime.h"

typedef struct { int32_t id; } Item;
typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

static Item _item_pool[2];
static uint8_t _item_pool_mask = 0;

static Item *Item_alloc(void) {
    for (int _i = 0; _i < 2; _i++) {
        if (!(_item_pool_mask & ((uint8_t)1 << _i))) {
            _item_pool_mask |= ((uint8_t)1 << _i);
            return &_item_pool[_i];
        }
    }
    return NULL;
}

static void Item_drop(Item *self) {
    if (self) _item_pool_mask &= ~((uint8_t)1 << (self - _item_pool));
}

Result_i32_TscError makeSum(void) {
    Item *_pool_0 = Item_alloc();
    if (_pool_0 == NULL) {
        return (Result_i32_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Item") }};
    }
    *_pool_0 = (Item){0};
    Item *a = _pool_0;
    a->id = 1;
    Item *_pool_1 = Item_alloc();
    if (_pool_1 == NULL) {
        return (Result_i32_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Item") }};
    }
    *_pool_1 = (Item){0};
    Item *b = _pool_1;
    b->id = 2;
    return (Result_i32_TscError){.ok = true, .value = (int32_t)((uint32_t)a->id + (uint32_t)b->id)};
    Item_drop(b);
    Item_drop(a);
}

int main(void) {
    TSC_INIT();
    Result_i32_TscError _res_2 = makeSum();
    if (!_res_2.ok) { tsc_panic("E409", _res_2.error.message); }
    tsc_out_i32(_res_2.value);
    tsc_out_ch('\n');
    return 0;
}
