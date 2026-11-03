import json
import logging
import os
import resource
import threading
import time
from typing import Any, Callable, Optional

from establishment.misc.ifconfig import get_default_network_interface
from establishment.misc.threading_helper import ThreadHandler
from establishment.funnel.encoder import StreamJSONEncoder
from establishment.funnel.redis_stream import RedisStreamPublisher, RetryRedis, get_default_redis_connection_pool

LIVE_STATUS_TIMEOUT_SECONDS = 60


def default_machine_id() -> Optional[int]:
    from django.conf import settings

    if hasattr(settings, "MOCK_MACHINE_ID"):
        return settings.MOCK_MACHINE_ID

    return 1


class ServiceStatus(object):
    log_info: dict[str, Any] = {}

    lock: Optional[threading.Lock] = None
    status: Optional[dict[str, Any]] = None
    stats: dict[str, Any] = {}
    mac_address: Optional[str] = None
    machine_address: Optional[str] = None
    pid: Optional[int] = None
    service_name: Optional[str] = None
    update_interval: Optional[float] = None
    status_stream: Optional[RedisStreamPublisher] = None
    init_time: Optional[float] = None
    machine_id: Optional[int] = None
    background_thread_handler: Optional[ThreadHandler] = None
    get_machine_id: Callable[[], Optional[int]] = default_machine_id  # You probably want to overwrite this

    @classmethod
    def init(cls, name: str, update_interval: float = 2.0):
        if hasattr(cls, "init_time") and cls.init_time is not None:
            raise Exception("Service status is already started, manually change the settings if you want")

        # TODO: we should have an option if we want to report CPU/memory info
        # TODO: should be support also app version information?

        cls.init_time = time.time()

        cls.service_name = name
        cls.lock = threading.Lock()
        cls.status = {}
        cls.update_interval = min(max(update_interval, 1.0), 30.0)

        cls.pid = os.getpid()
        ethernet_info = get_default_network_interface()

        cls.mac_address = ethernet_info["mac"]
        cls.machine_address = ethernet_info.get("ip", "127.0.0.1")

        cls.log_info = {
            "name": cls.service_name,
            "pid": cls.pid,
            "initTime": cls.init_time,
            "machineIP": cls.machine_address,
        }

        cls.machine_id = cls.get_machine_id()

        cls.status_stream = RedisStreamPublisher("service_status", persistence=False)

        cls.background_thread_handler = ThreadHandler("service_status_update", cls.background_thread)

    @classmethod
    def update_status(cls, status_values):
        with cls.lock:
            cls.status.update(status_values)

    @classmethod
    def set(cls, key, value):
        with cls.lock:
            cls.status[key] = value

    @classmethod
    def increm(cls, name, value=1, init_missing=True):
        """
        Increment a status counter with the give value.
        TODO: initialize the counter if it doesn't exist
        :param name: The counter name
        :param value: The value to increment
        :return: The new value
        """
        with cls.lock:
            if init_missing and name not in cls.status:
                cls.stats[name] = 0
            cls.status[name] += value
            return cls.status[name]

    @classmethod
    def log_json(cls):
        return cls.log_info

    @classmethod
    def publish_status(cls, lifecycle: Optional[str] = None):
        assert cls.lock is not None and cls.status is not None and cls.status_stream is not None
        assert cls.update_interval is not None and cls.init_time is not None
        temp_status: dict[str, Any] = {}

        # Create a thread-safe copy of the status object
        with cls.lock:
            temp_status.update(cls.status)

        rusage = resource.getrusage(resource.RUSAGE_SELF)

        # Always overwrite these (and not keep them in cls.status) to always be sure they are right
        temp_status["uid"] = cls.mac_address
        temp_status["machineAddress"] = cls.machine_address
        temp_status["pid"] = cls.pid
        temp_status["service"] = cls.service_name
        temp_status["time"] = time.time()
        temp_status["updateInterval"] = cls.update_interval * 1000.0
        temp_status["peakMemUsage"] = rusage.ru_maxrss * resource.getpagesize()
        temp_status["userCPU"] = rusage.ru_utime
        temp_status["systemCPU"] = rusage.ru_stime
        temp_status["softPageFaults"] = rusage.ru_minflt
        temp_status["hardPageFaults"] = rusage.ru_majflt
        temp_status["swapouts"] = rusage.ru_nswap
        temp_status["voluntaryContextSwitches"] = rusage.ru_nvcsw
        temp_status["involuntaryContextSwitches"] = rusage.ru_nivcsw
        temp_status["uptime"] = time.time() - cls.init_time

        if lifecycle is not None:
            temp_status["lifecycle"] = lifecycle

        response = {
            "objectType": "MachineInstance",
            "type": "serviceStatusUpdate",
            "objectId": cls.machine_id,
            "data": {},
            "serviceStatus": temp_status
        }

        cls.status_stream.publish_json(response)
        cls.save_status(temp_status, lifecycle)

    @staticmethod
    def get_redis_connection() -> RetryRedis:
        return RetryRedis(connection_pool=get_default_redis_connection_pool())

    # The set of machine ids running a service, beside which each machine keeps a status key that expires unless it beats
    @staticmethod
    def get_machines_key(service_name: str) -> str:
        return "service_status:" + service_name

    @classmethod
    def save_status(cls, status: dict[str, Any], lifecycle: Optional[str]):
        assert cls.service_name is not None
        connection = cls.get_redis_connection()
        machines_key = cls.get_machines_key(cls.service_name)
        machine_id = str(cls.machine_id)
        status_key = f"{machines_key}:{machine_id}"
        if lifecycle == "stop":
            connection.delete(status_key)
            connection.srem(machines_key, machine_id)
        else:
            connection.setex(status_key, LIVE_STATUS_TIMEOUT_SECONDS, StreamJSONEncoder.dumps(status))
            connection.sadd(machines_key, machine_id)

    # The last status of every machine whose service beat within the timeout
    @classmethod
    def get_live_statuses(cls, service_name: str) -> list[dict[str, Any]]:
        connection = cls.get_redis_connection()
        machines_key = cls.get_machines_key(service_name)
        machine_ids = [machine_id.decode() for machine_id in connection.smembers(machines_key)]
        if not machine_ids:
            return []
        statuses = connection.mget([f"{machines_key}:{machine_id}" for machine_id in machine_ids])
        # Forgets machines that stopped beating without saying so
        expired_ids = [machine_id for machine_id, status in zip(machine_ids, statuses) if status is None]
        if expired_ids:
            connection.srem(machines_key, *expired_ids)
        return [json.loads(status) for status in statuses if status is not None]

    # A failed beat is skipped rather than ending the thread, which would make a working service look dead
    @classmethod
    def try_publish_status(cls, lifecycle: Optional[str] = None):
        try:
            cls.publish_status(lifecycle)
        except Exception:
            logging.getLogger(cls.service_name).warning("Failed to publish the service status", exc_info=True)

    @classmethod
    def background_thread(cls):
        #TODO: should utils have a method for calling a function ever x seconds
        # Urs: Maybe, but not for this usecase anymore
        cls.try_publish_status("start")
        time.sleep(1.5)
        while True:
            update_call_start = time.time()
            cls.try_publish_status()
            update_duration = time.time() - update_call_start
            time_to_sleep = max(cls.update_interval - update_duration, 0.0)
            time.sleep(time_to_sleep)

    @classmethod
    def publish_stop(cls):
        cls.publish_status(lifecycle="stop")
